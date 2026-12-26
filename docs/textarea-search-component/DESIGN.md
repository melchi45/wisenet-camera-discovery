# DESIGN — Textarea Search Component

| | |
|---|---|
| Title | Textarea Search Component — Design Document |
| Abstract | Why a separate component from `mountDisclosure()`, the line-matching/highlight/scroll technique, the sticky-scroll pause logic, and the `shouldAutoScrollToBottom()` registry `helpers.ts` consults. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial DESIGN. |
| 1.1 | 2026-09-16 | Youngho Kim | Follow-up additions (FR-14..FR-18), requested directly by the user: fixed a real focus-stealing bug found while implementing them (`revealMatch()` no longer calls `target.focus()`); added "Why a match gutter, not a full-text highlight overlay" and "Keeping an active search in sync with newly-appended content" design sections; Components (Files) list corrected for the renamed `.ts-search-toggle-label` class and the new `.ts-textarea-wrap`/`.ts-match-gutter` markup. |
| 1.2 | 2026-09-16 | Youngho Kim | Two real bugs reported directly by the user against the shipped build, both fixed. (1) v1.1's `target.focus()` removal alone turned out not to be the full/robust fix — `revealMatch()` still ran on every keystroke (selecting/scrolling the target), which is a real disturbance even without a focus call; redesigned as "deferred reveal" (FR-19/FR-20) — see that section below. (2) A second, previously-undiscovered root cause of "the scroll doesn't stop": `appendLogPanelLine()`'s `el.value = next` can itself reset a *focused* target's scrollTop/selection as a native browser side effect, entirely independent of `scrollbottom()`'s own gating — see "Why `appendLogPanelLine()` also needs to preserve scrollTop/selection" below (FR-21). |
| 1.3 | 2026-09-16 | Youngho Kim | Added `onSearchArchive` (FR-22..FR-24) wiring `../log-archive-component/`'s `searchArchive()` into a commit alongside the existing live-match reveal — see "Archive search: composed via a callback, not a direct import" below. |
| 1.4 | 2026-09-16 | Youngho Kim | Two more real bugs in `revealMatch()`, reported directly by the user. (1) It only ever moved the target's own internal `scrollTop`, never checking whether the panel was visible within the PAGE's own scroll — invisible/useless when it wasn't, which is what was actually behind "can't reach the match"/"it's freezing the page's scroll" reports. Fixed with `scrollIntoView({block:'nearest', inline:'nearest'})`, deliberately run BEFORE the target's own `scrollTop` write so the two operations (page-level vs. target-internal) can never fight each other — see "Page-level vs. target-internal scroll are two separate operations" below. (2) The `scrollTop` calculation itself (`lineIndex × lineHeight`) silently assumed every logical line renders as exactly one row — false for any long line that wraps (common for `fastJsonStringfy()`-serialized debug entries). Replaced with `measureOffsetTop()`, a hidden-mirror-`<div>` "textarea caret position" measurement — see "Line-wrap-aware reveal position" below. Revised FR-8 (SRS.md) accordingly. |
| 1.5 | 2026-09-16 | Youngho Kim | Added FR-25 and "Trimming is deferred, not just the explicit scroll, while paused" — a deeper root cause behind the same class of report, found after v1.4 shipped: trimming shifts every character after the cut regardless of scrollTop preservation, so `appendLogPanelLine()` now trims against a much higher `LOG_PANEL_PAUSED_MAX_CHARS` ceiling while paused, deferred (not skipped) until auto-scroll resumes. Also corrects v1.2's "Why `appendLogPanelLine()` also needs to preserve scrollTop/selection" section, whose closing paragraph had called this shift a "rare edge case" — it wasn't. |
| 1.6 | 2026-09-16 | Youngho Kim | Five more real reports from a live screenshot of the ONVIF Information panel. Added FR-26..FR-29 (SRS.md) and five new design sections below: "`notifyContentChanged()` is throttled" (the actual root cause of a reported memory/CPU blowup — not the buffer cap itself), "The current tick reuses the reveal's own accurate position" (gutter/scroll-position mismatch), "Gutter ticks are clickable", "The placeholder is now always a combined example" (revised FR-7), and "A manual selection is also a pause condition" (Ctrl+A/Ctrl+C not working while a panel streamed). Also corrects "Line-wrap-aware reveal position" and "Why a match gutter, not a full-text highlight overlay"'s claims that gutter ticks are *always* on the cheap approximation — now true only for non-current ticks. |
| 1.8 | 2026-09-17 | Youngho Kim | Requested fundamental review of log-panel memory use. Added FR-31..FR-34 and "The append path itself was the cost, not how often it trimmed" below — `appendLogPanelLine()` now splices via `setRangeText()` instead of rebuilding `value`, trims from its own numeric line accounting, archives on append, reads both ceilings from the Settings Dashboard, and `#result` (previously uncapped entirely) is bounded via the `discover` event. Planned and approved via `EnterPlanMode`/`ExitPlanMode`, with the three `setRangeText()` assumptions browser-verified by a throwaway probe first. |
| 1.9 | 2026-12-14 | Youngho Kim | SRS FR-1 v1.9: pausing now also requires recent user input (`lastUserScrollIntentAt`, 1000ms window, cleared on reaching the bottom). Host-side context: `src/shared-v2/` FR-12.8 defers the auto-scroll to `requestAnimationFrame` to stop a per-line forced layout that froze the page on a TID-A801's ONVIF feed; without this, the browser's own content-change `scroll` events latched panels into "paused". Also: this component was bundled twice in the shipped `window.js` when built from a lowercase-drive cwd, so `shouldAutoScrollToBottom()` queried an empty controller map and always returned `true` — fixed in `scripts/build.js` (see repo `MEMORY.md`). |
| 1.7 | 2026-09-16 | Youngho Kim | A follow-up report after v1.6 shipped: memory still climbing specifically while ONVIF Information actively received data. Added FR-30 and "Trim hysteresis: the cap itself was never the leak" below — planned with the user via `EnterPlanMode`/`ExitPlanMode` before implementation, per their explicit request for a root-cause fix plan (not an immediate patch). |
| 1.9 | 2026-12-16 | Youngho Kim | FR-12.10 in `docs/window-ui/` (`src/shared-v2/`): every `#result` line, `socket.ts`'s included, now goes through `appendLogPanelLine()`, so Discovery's search stays in sync and its lines are archived on append. The `#result` gaps below are closed for `src/shared-v2/`; left in place as history. |

## Why a new component, not an addition to `mountDisclosure()`

Explicit user answer (see MRD.md's "Alternatives considered"): `mountDisclosure()` keeps its
existing strict progressive-enhancement contract — enhance existing markup, never generate any.
`mountTextareaSearch()` is a sibling component wired in alongside it (`debugPanels.ts` calls both,
back to back, for each panel), not a config option added to it. The two compose via plain DOM ids:
`mountDisclosure()` owns the `<details>`/`<summary>` around a panel, `mountTextareaSearch()` owns an
empty `<div>` placed after that panel's `<textarea>`, inside the same `.disclosure-content`.

## Why this component DOES generate markup (departure from switch/disclosure's rule)

`src/component/switch/` and `src/component/disclosure/` both progressively enhance markup that
already expresses the real state (a checkbox, radios, buttons, a `<details>`'s `open` attribute) —
there is always something pre-existing worth preserving. A search bar has no such pre-existing
state to preserve; `window.html` only provides an empty `<div id="..._search">` as a mount point.
Generating the input/checkbox/buttons from `mountTextareaSearch()` itself, rather than hand-writing
five near-identical blocks across four panels in `window.html`, keeps the markup in one place and
avoids drift between panels. This is a deliberate, narrow exception — not a precedent for changing
switch/disclosure's own rule, which still applies to them exactly as before.

## Sticky-scroll: a pure function of scroll position, not of scroll *source*

FR-1/FR-2 recompute `scrollPositionPaused` from the target's scroll position on every `scroll`
event, regardless of what caused it (a user drag, a keyboard scroll, or this component's own
programmatic `scrollTop` write from `revealMatch()`/`scrollbottom()`). This is intentional, not an
oversight: distinguishing "user scroll" from "programmatic scroll" would need extra bookkeeping
(guarding against a script-triggered `scroll` event's own recursion) for no behavioral difference —
whatever caused a scroll, ending up away from the bottom should pause, and ending up at the bottom
should resume. Appending text via `.value +=` does not by itself fire a `scroll` event (only a
`scrollTop`/`scrollLeft` *change* does), so a paused panel that keeps growing correctly stays
paused with no extra event needed — the position-based recomputation on the next real scroll event
is enough to keep the flag accurate.

## The `shouldAutoScrollToBottom()` registry

`helpers.ts`'s `scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()` are free functions with
no reference to any `mountTextareaSearch()` controller — they're the existing FR-12.3/12.4 choke
points, called from many sites, and threading a controller reference through all of them would be
significant unwanted churn for three one-line gates. Instead, `mountTextareaSearch()` registers its
controller in a module-level `Map<targetId, TextareaSearchController>`, and the exported
`shouldAutoScrollToBottom(targetId)` free function looks it up by id — the same "id is the contract"
pattern `document.getElementById()` calls throughout this codebase already rely on. A `targetId`
never mounted (e.g. a hypothetical future log panel that doesn't opt in) resolves to `true`, so the
legacy always-scroll behavior is the default absent an explicit mount.

## Line matching, highlight, and reveal

`computeLines()` splits the target's value into `{start, end}` character-offset ranges once per
search/navigation, from which:

- **Matching**: each line's own substring is tested against a `RegExp` built from the query (regex
  mode: as-typed; plain mode: `escapeForPlainSearch()`'s metacharacter-escaped form), both cases
  compiled with the `'i'` flag. A line counts as matching if the regex matches anywhere within it —
  Prev/Next never need to distinguish *which* match on a multi-match line, since the whole line is
  what gets selected and scrolled to (FR-8).
- **Highlight**: a `<textarea>` has no `<mark>`-equivalent — its only native "highlighted text" is
  the browser's own text selection. `target.setSelectionRange(line.start, line.end)` selects the
  whole matching line. Deliberately does **not** call `target.focus()` first — an earlier version
  did, which was a real bug (`setSelectionRange()` still records/shows the selection, in the
  browser's own muted "inactive selection" color, without moving focus anywhere). `revealMatch()`
  itself is now only ever called from an explicit commit (FR-19/FR-20), not from every keystroke —
  see "Deferred reveal" below for why removing just the `.focus()` call turned out not to be enough.
- **Reveal**: two deliberately separate operations — see "Page-level vs. target-internal scroll are
  two separate operations" and "Line-wrap-aware reveal position" below for why each exists and what
  bug each one fixes.

## Page-level vs. target-internal scroll are two separate operations

A real bug reported directly by the user: `revealMatch()` used to only ever set the target's own
`scrollTop` — it never checked whether the *panel itself* was currently visible within the page's
own scroll (`.disclosure-content` → `#control-panel` → the window). If the panel was scrolled out of
view, moving only its internal scroll position was invisible to the user — indistinguishable from
"nothing happened" — which is what was actually behind reports of "the scroll doesn't reach the
match" and "it's freezing the page's scroll" (a mouse wheel hovering over a now-not-at-its-edge
textarea gets captured by *that* element's own nested scroll first, standard browser scroll-chaining
behavior, which reads as "the page is stuck" when the user's real goal — seeing the match — was never
achieved by the internal-only scroll in the first place).

Fixed by treating these as two genuinely separate operations, run in this order specifically so
neither can fight the other:

1. `target.scrollIntoView({ block: 'nearest', inline: 'nearest' })` — walks every scrollable
   ANCESTOR to bring the target's bounding box into view, and does **not** touch the target's own
   internal `scrollTop` at all (that's an entirely separate property/mechanism) — `'nearest'` means
   it only moves an ancestor if the target isn't already sufficiently visible, so a panel that's
   already on-screen sees no scroll jump on every single commit.
2. The target's own `scrollTop`, set afterward (see "Line-wrap-aware reveal position" below) — since
   step 1 never touches this property, there's no ordering hazard between the two.

## Line-wrap-aware reveal position

A second, related bug found while fixing the one above: the original `desiredScrollTop` calculation
was `matchingLineIndex × lineHeight` — silently assuming every logical (`\n`-delimited) "line" always
renders as exactly one visual row. False for any single line long enough to wrap (common in
`#debug`/`#rtsp`: a single `fastJsonStringfy()`-serialized object is one logical line, often many
rendered rows once wrapped) — every line of real content *before* the match inflated the error
between the naive estimate and the true position, in the worst case landing the "centered" view far
from the actual match.

Fixed with the standard "textarea caret position" technique, since no native API answers "where does
character N render vertically" for a `<textarea>`: `measureOffsetTop()` maintains one hidden mirror
`<div>` per target (`position: absolute; visibility: hidden`, off-screen, cached per target via
`WeakMap` rather than created/destroyed on every reveal), copies the target's exact box model and
font (`width`, `padding`, `border`, `font-*`, `letter-spacing`, `line-height`) plus matching wrap
behavior (`white-space: pre-wrap; overflow-wrap/word-break: break-word`), sets its content to
`target.value.slice(0, charOffset)`, and appends a one-character marker `<span>` right after — that
marker's `offsetTop` (forcing a real layout pass, hence only ever called on a commit, never a
keystroke) is exactly where that character renders, wrapping included. Only used for `revealMatch()`
(called once per commit); the match gutter's own tick positions are, for every match OTHER than the
currently-revealed one, deliberately left on the cheaper, "roughly where" proportional-to-`scrollHeight`
math (PRD.md/this doc's own "Why a match gutter, not a full-text highlight overlay") — running this
per-character mirror measurement for every matching line on every keystroke-adjacent gutter re-render
would be far more layout-thrashing than the gutter's own stated precision needs. **The one exception,
added later, is the current match's own tick** — see "The current tick reuses the reveal's own
accurate position" below.

## Regex safety

`new RegExp(query, 'i')` is user input compiled directly — this is the same trust boundary as any
other client-side search box (the pattern only ever runs against this page's own DOM text, in this
page's own JS engine, never sent anywhere or `eval`'d), so no additional sanitization is needed
beyond the existing try/catch (FR-6) that turns a malformed pattern into a visible error state
instead of an uncaught exception.

## Deferred reveal: why typing alone must never touch the target

v1.1 fixed the reported "can't type more than one character" bug by removing `revealMatch()`'s
`target.focus()` call, reasoning that `setSelectionRange()` alone doesn't move focus. That was true,
but incomplete: `revealMatch()` still ran on **every keystroke** (via the `'input'` listener calling
`runSearch()`, which called `revealMatch()` for the first match), and the user reported the same
class of symptom persisting. Two things were wrong with stopping at just the `.focus()` removal:

- **`setSelectionRange()`/`scrollTop` changing on every keystroke is itself a disturbance**, focus
  or not — the visible selection/scroll position jumping around while the user is still typing is
  not the intended experience even when it doesn't break typing outright, and left a *general*
  design smell: this component was calling the "move the view" function far more often than any
  user action actually asked for one.
- **A textarea CAN still end up focused** by an ordinary, unrelated user action — clicking directly
  into the panel to read or manually select some text, for instance — and once it is, later
  `appendLogPanelLine()` calls can trigger the native scrollTop-reset behavior described below
  (FR-21) *regardless* of whether `revealMatch()` itself ever calls `.focus()`. The two bugs
  compound: frequent, typing-triggered `revealMatch()` calls made the window for "the target
  happens to be focused when new content arrives" far wider than it needed to be.

The fix (FR-19/FR-20): typing, and toggling Regex/Case, now only ever recompute the match
list/count/gutter — never `revealMatch()`. A match is revealed **only** on an explicit commit:
clicking the new Search button, clicking Next/Prev, or pressing Enter/Shift+Enter. This is also
simply a better-defined interaction model on its own merits (independent of the bug it fixes): the
user's typing is never interrupted by anything happening to the textarea, and "which match is
current" is a well-defined question only once the user has actually asked to see one (`currentIndex
=== -1` means "no commit yet for this query" — `goTo()` always lands on the first match from that
state, matching a typical browser find-bar's first Enter/Next press). `updateCountLabel()`'s
`"{total} found"` wording (FR-9) exists specifically for this pre-commit state, to still give
live feedback while typing without implying any particular line is "the current one" yet.

## Why `appendLogPanelLine()` also needs to preserve scrollTop/selection

A second, independent bug behind the same "the scroll doesn't stop" user report: setting a
`<textarea>`'s `.value` (what `appendLogPanelLine()` does on every log line) can itself reset that
element's own `scrollTop`/selection as a native browser side effect — most reliably reproduced while
the element currently has focus. This has **nothing to do with** `mountTextareaSearch()`'s own code:
`scrollbottom()`'s `shouldAutoScrollToBottom()` gate only controls one specific, separate action (an
*explicit* `psconsole.scrollTop = psconsole.scrollHeight - psconsole.clientHeight` assignment) — it
was never in a position to prevent a side effect of a completely different line, the
`el.value = next` assignment inside `appendLogPanelLine()` itself, which runs unconditionally,
*before* `scrollbottom()` is even called.

Concretely, this meant: even with FR-19's deferred reveal in place (so `mountTextareaSearch()`
itself was no longer moving the target's scroll/selection while typing), a panel that happened to
have focus (clicked into directly by the user, or, before the fix above, momentarily focused by a
stray `revealMatch()` call) would still visibly drift/scroll on every subsequent appended line —
looking exactly like "sticky-scroll isn't working" even though `shouldAutoScrollToBottom()` was
correctly returning `false` the whole time.

Fix (FR-21): `appendLogPanelLine()` now captures `scrollTop`/`selectionStart`/`selectionEnd`
immediately before its own `.value =` reassignment, and restores all three immediately after,
whenever `shouldAutoScrollToBottom(el.id)` is currently `false` — i.e. exactly the same condition
that already made `scrollbottom()` skip its own explicit scroll-to-bottom. This closes the gap for
**both** the plain "scrolled away from the bottom to read" case (FR-1) and the "an active search is
paused" case (FR-3) alike — the bug was never specific to search, just far more likely to be
noticed there since the whole point of a revealed match is to hold still while the user looks at it.
Restoring the selection alongside `scrollTop` is a best-effort measure: if `appendLogPanelLine()`'s
own FR-12.7 trimming shifted the buffer in the same call (dropping whole lines from the front), the
restored offsets could point at slightly different text than before until the next explicit
navigation — judged an acceptable, rare (100,000-character threshold) edge case rather than a reason
to skip restoring the far more commonly useful `scrollTop`. **Revised by the section immediately
below**: this "rare" judgment turned out to be wrong — for a busy panel (ONVIF in particular),
crossing 100,000 characters happens within seconds, not rarely, making the shift a real, frequent
problem rather than an edge case.

## Trimming is deferred, not just the explicit scroll, while paused

A third, deeper bug behind the same class of report, found after FR-21 above already shipped: even
with `scrollTop` numerically *preserved*, `appendLogPanelLine()`'s own trimming (FR-12.7,
`LOG_PANEL_MAX_CHARS`) removes characters from the **front** of the buffer once it's exceeded — which
shifts the position of every character after the cut, including whatever the user currently has
centered in view via a search. A fixed `scrollTop` pixel value showing *different, shifted* text on
every subsequent trim is functionally indistinguishable from continuous scrolling, even though the
`scrollTop` property itself never changes — reported directly by the user as a revealed match's
gutter tick continuously drifting upward for as long as new content kept arriving. This is exactly
the case the paragraph above dismissed as a "rare edge case" — in practice, for any panel receiving
content at a real rate (ONVIF metadata above all), crossing the 100,000-character threshold takes
seconds, not rarely, so this shift was happening on nearly every trim during any non-trivial search
session.

Fixed by making the trim threshold itself depend on pause state, not just the explicit "scroll to
bottom" line and the scrollTop-restore: `appendLogPanelLine()` now computes `preservePosition` (from
`shouldAutoScrollToBottom(el.id)`) **first**, and trims against `LOG_PANEL_PAUSED_MAX_CHARS`
(2,000,000 characters — 20× the normal cap) instead of `LOG_PANEL_MAX_CHARS` whenever paused. While a
search is active (or the user has manually scrolled away from the bottom), the buffer is allowed to
grow well past the normal cap — content at a fixed viewport position genuinely stops shifting,
because nothing removes characters ahead of it — and catches up (trims/archives the entire backlog in
one shot, same trim/archive code path, just a different threshold) the instant `notifyContentChanged()`
next runs after auto-scroll resumes.

This doesn't reopen the original unbounded-growth leak (`MEMORY.md`, `PRD.md`): the 2,000,000-
character ceiling is still a **hard bound**, not the original code's total absence of one — roughly
40× the previous incident's scale headroom in the worst case a user leaves a search open indefinitely
against a maximally busy panel, while comfortably covering any realistic search session's duration
(minutes, not the hours needed to accumulate 2,000,000 characters even from a per-video-frame ONVIF
feed). `log-archive.ts` still receives and preserves whatever eventually gets trimmed either way —
this section only changes *when* that trim happens, not whether content is ever lost.

## Trim hysteresis: the cap itself was never the leak

A follow-up user report after the previous fixes above (FR-25's paused ceiling, FR-29's
`notifyContentChanged()` throttle) had already shipped: memory kept climbing specifically while the
ONVIF Information panel was actively receiving data (one metadata frame per video frame). Re-reading
`appendLogPanelLine()` confirmed the cap itself genuinely still held — this needed a *third*, distinct
root cause, not a sign either earlier fix was incomplete.

Found it in the trim condition's own frequency, not its correctness:

```ts
let next = el.value + data + '\r\n';       // reads back the ENTIRE current buffer
if (next.length > cap) {                    // true again on almost every subsequent call once
  ...                                        // steady-state is reached
  next = next.slice(trimBoundary);          // O(buffer size) copy
}
```

Once a panel reaches its steady-state size (nearly instantly for a per-frame source), the buffer sits
right at `cap`. One more appended line pushes `next.length` back over `cap` again immediately — so
`next.length > cap` is true on essentially **every single call**, meaning the full `el.value`
read-back + `indexOf` boundary scan + `slice()` copy (each an O(buffer size) operation — up to
100,000 or, while paused, 2,000,000 characters) ran on every single incoming ONVIF frame, at whatever
rate the camera sent them (potentially dozens of times per second). This is not unbounded *reachable*
memory — the logical content size was always correctly capped — but sustained, high-frequency
large-string churn: each trim call flattens/copies a large string and immediately produces the old one
as garbage, continuously, fast enough to outpace how promptly V8 reclaims and the OS reflects that
back in a task manager reading. (`.slice()` has a related, compounding subtlety: a sliced string keeps
a strong reference to its *entire* parent buffer, not just the visible substring, until the next full
flatten — e.g. the very next concatenation — so there's a real transient spike between one trim and
the next, on top of the raw copy cost itself.) The practical effect matches the report exactly: memory
that appears to continuously climb for as long as the high-frequency source keeps flowing, even though
nothing is retained forever.

Neither of the two earlier fixes could have caught this, because each addresses a different function's
own separate cost:

- FR-25 (the paused ceiling) changed *how large* `cap` is while paused — it made each individual trim
  more expensive (up to 20× the character count to copy), but didn't change *how often* a trim fires.
- FR-29 (`notifyContentChanged()`'s throttle) bounds a **different** function's own O(buffer size)
  work (the search re-scan/gutter rebuild) to at most once per 500ms — it has no effect on
  `appendLogPanelLine()`'s own trim, which runs unconditionally on every append whether or not a
  search is even active.

Fixed (FR-30) with hysteresis: trim less *often*, not less *thoroughly*. `TRIM_HYSTERESIS_RATIO`
(1.25) changes only the trigger —

```ts
if (next.length > cap * TRIM_HYSTERESIS_RATIO) {
  const boundary = next.indexOf('\n', next.length - cap);   // unchanged -- still targets cap
  ...
}
```

— the boundary search/slice logic is untouched, and already targets trimming back down to ~`cap`
regardless of how far over the (now higher) trigger the buffer was, so the steady-state ceiling is
exactly the same as before. Only the *frequency* of paying the O(buffer size) cost drops, roughly in
proportion to `(cap × (ratio − 1)) / average appended line length` — for a `cap` of 100,000 and a
typical few-hundred-to-low-thousands-character ONVIF frame, on the order of a 10×-to-100× reduction in
how often the expensive path runs. The trade-off is a bounded, modest increase in worst-case peak size
(up to `cap × 1.25` instead of `cap`) — still a hard bound, not a reopening of the original
unbounded-growth leak this cap exists to prevent.

**Alternative considered, not chosen**: decoupling the retained history from the displayed `.value`
entirely (an in-memory array of lines, joined and assigned to the `<textarea>` only periodically)
would also reduce the browser's own textarea layout/reflow cost for very large content, not just the
JS-string churn. Rejected as the primary fix here: `textarea-search.ts`'s matching/gutter/reveal logic
and `appendToArchive()`'s trim hand-off both assume `target.value` is a live, always-current, single
string — decoupling that would be a materially bigger, riskier change across multiple files for
uncertain marginal benefit beyond what hysteresis already addresses directly. Worth revisiting only if
a real, extended-session measurement shows hysteresis alone isn't sufficient.

## The append path itself was the cost, not how often it trimmed

Asked for a fundamental review of log-panel memory use (rather than another cap tweak), the honest
finding was that all three previous fixes — FR-25's paused ceiling, FR-29's `notifyContentChanged()`
throttle, FR-30's trim hysteresis — changed only *how often* something expensive ran, and none
touched what ran on **every single append**:

```ts
let next = el.value + data + '\r\n';   // read the WHOLE buffer back, build a full copy
if (next.length > cap * ratio) { ... } // (sometimes) scan + slice
el.value = next;                        // write the WHOLE buffer back
```

The read-copy-write happened whether or not anything was trimmed. With the paused ceiling at
2,000,000 characters and one append per video frame, that is tens of megabytes per second of
large-string garbage, continuously — which is what "메모리가 지속적으로 증가" actually describes.
Hysteresis reduced the scan/slice but left the copy untouched, which is why it barely helped.

**The fix is to stop treating the element as a value to rebuild and start treating it as a buffer to
splice.** `setRangeText()` does an in-place splice inside the element: appending is
`setRangeText(line, textLength, textLength, 'preserve')`, trimming is `setRangeText('', 0, n,
'preserve')`. Neither touches the `value` getter or setter, so the per-append cost drops from
O(buffer) to O(appended line).

Three properties this depends on were verified in a real browser *before* the rewrite (this repo has
been burned by assumed spec behavior here before — see TC-54's `\r\n` normalization finding):

| Question | Answer |
|---|---|
| Does the markup's `maxlength="5000"` limit a script-driven `setRangeText()`? | No — grew past it freely |
| Does `setRangeText()` fire `input`? (`debugPanels.ts` has a listener that truncates to `maxLength`) | No — zero events |
| Does `'preserve'` keep an existing selection across the splice? | Yes — length preserved exactly |
| Does `setRangeText('', 0, n)` front-trim exactly `n`? | Yes |

The selection answer matters beyond performance: FR-26 (Ctrl+A/Ctrl+C surviving incoming lines) used
to need a manual `selectionStart`/`selectionEnd` save-and-restore around the value assignment, which
could not correct for a front-trim shifting every offset. `'preserve'` handles both cases natively,
so that manual restore is gone.

**Keeping the trim numeric.** Trimming still needs to know where the oldest line boundary is. Rather
than scanning the buffer for it, the file keeps a small per-panel record (total length, plus each
retained line's length) and computes the boundary arithmetically. That record is *derived*, so it
can go stale whenever something writes the element outside this path — `oncleardebug()`'s
`value = ''`, a user typing into the panel, a test seeding `value`. It self-heals by comparing
against `el.textLength` (a plain IDL number — unlike `value`, reading it does not materialize a
string) and rebuilding from one full read when they disagree, so no caller has to remember to
invalidate anything.

One subtlety worth its own note: the length actually inserted is re-read from `el.textLength` after
each splice rather than assumed from the string's own length. `beautifyXml()` joins ONVIF metadata
with `\r\n`, and the element collapses each of those to a single `\n` — assuming the pre-insert
length would drift the accounting by one character per embedded newline, on every append, and the
self-healing rebuild would then fire *every single time*, silently converting this optimization back
into the full-buffer read it replaced. TC-36 tests this by ordering (a drifted offset splices new
frames into the middle of the buffer), since total length alone cannot detect it.

**Archiving moved to the append side.** A numeric trim has no trimmed-off text to hand to
`appendToArchive()`, and reading it back would undo the whole point, so each line is archived as it
arrives instead. The archive consequently holds what is still on screen too, so
`renderArchiveResults()` now filters out archived lines identical to a current live match — without
that, every live match would appear a second time in the archive list, which reads as a bug. A real
improvement falls out of this: the archive file now contains recent content, where previously it only
ever received what had already scrolled past the cap.

**`#result` had no ceiling at all.** `src/common/scripts/socket.ts` writes it with `value +=`
directly and is reused unmodified (`docs/window-ui/PRD.md`'s Non-Goals), so it never went through
`appendLogPanelLine()` — it grew for the life of the page. `debugPanels.ts` now hooks the `discover`
event `socket.ts` already dispatches on `window` and applies the same numeric trim, without forking
`socket.ts`. Its trimmed content is not archived (there is no append-time hook to archive from);
discovery output is low-volume and already mirrored in the discovery table, so that is an accepted
gap rather than a reason to fork. *(v1.9: since `docs/window-ui/` FR-12.10, `debugPanels.ts` routes
`socket.ts`'s `#result` writes through `appendLogPanelLine()` without forking it, so those lines are
archived on append and the `discover`-event trim is only a backstop.)*

**Capacity became a setting, not a constant.** Both ceilings now come from the Settings Dashboard
(`getLogPanelSettings()`), read fresh per append, defaulting to the previous constants so nothing
changes for anyone who never opens the dialog. This was the user's explicit choice over picking one
smaller fixed number — as was keeping paused accumulation (rather than freezing the view while
paused, the alternative considered).

## Why a match gutter, not a full-text highlight overlay

Highlighting every match's background (not just the current one) at first suggests the classic
code-editor technique: an absolutely-positioned `<div>` mirroring the target's text with `<mark>`s
around matching lines, layered visually behind the (transparently-backgrounded) real `<textarea>`
so its own selectable/interactive text renders on top. That approach was considered and rejected in
favor of the minimap-style gutter (FR-16) actually implemented, for three concrete reasons:

- **No HTML-injection surface.** A mirror overlay needs the target's *current text* rendered as
  markup (to wrap only the matching portions in `<mark>`), and these panels display content that
  ultimately comes from the network (camera SUNAPI/ONVIF responses) — building that markup via
  `innerHTML` string concatenation would be a real stored-XSS surface, and even a fully
  DOM-API-only version (`createElement`/`createTextNode`, no `innerHTML`) is meaningfully more
  code to get right than "no untrusted content ever reaches the DOM as markup" (the gutter's ticks
  carry no text content at all — just an id-derived position).
- **No font-metric mirroring to keep in sync.** A mirror overlay must match the target's
  `<textarea>`'s font, padding, border, and wrapping behavior *exactly*, or the highlighted regions
  drift out of alignment with the real text underneath — fragile against any future
  `window.css`/`textarea-search.css` change, and (per this codebase's `resize: vertical` textareas)
  against the user resizing the panel too. The gutter only ever needs one already-measured value,
  `measureLineHeight()` (already used for FR-8's reveal-scroll), and its own container's box —
  nothing about the target's font/wrap metrics needs duplicating.
- **Cheaper to recompute on every keystroke and every `notifyContentChanged()` call.** A mirror
  overlay re-renders a DOM structure proportional to the *entire* panel's text (up to
  `LOG_PANEL_MAX_CHARS`, 100,000 characters) on every search input change; the gutter re-renders
  proportional only to the *match count*, typically a small fraction of the panel's line count.

The trade-off: the gutter shows *where* matches are, not a tinted preview of the matching text
itself the way a full overlay would. Given FR-8 already highlights+reveals the current match
directly on the textarea (native selection, real text, no overlay needed at all for that one line),
the gutter's job is only "how many, and roughly where" for the rest — judged sufficient for a log
viewer's search, where the point is finding and jumping to a line, not previewing all of them
in place.

## The current tick reuses the reveal's own accurate position

A real user report, from a live screenshot: searching "Motion" in the ONVIF Information panel (whose
content is heavily-wrapped `beautifyXml()` output) showed a gutter tick whose position visibly
disagreed with where the panel actually scrolled to for that same match. The cause: `revealMatch()`
(FR-8) already computes the *accurate*, line-wrap-aware `measureOffsetTop()` position for whichever
match it's revealing, but `renderGutter()` (FR-16) independently recomputed that same match's tick
using the *cheap* `matchingLineIndex × lineHeight` approximation — for content where one earlier
logical line wraps into many rows (exactly the ONVIF XML case), the two numbers diverge
substantially, and the user is looking at both at once (the reveal's scroll position, and the tick
that's supposed to depict it).

Fixed (FR-28) by having `revealMatch()` stash the `measureOffsetTop()` value it already computed
(`currentMatchContentTop`) and having `renderGutter()` use that exact value — converted into the same
gutter-proportional space via `(currentMatchContentTop / totalHeight) × gutterHeight` — for whichever
tick's index equals `currentIndex`, falling back to the normal cheap math for every other tick. This
doesn't reopen the performance concern "Line-wrap-aware reveal position" raised (mirror-measuring
every match on every keystroke): typing never sets `currentIndex` to a real match (FR-19's deferred
reveal), so during typing `currentMatchContentTop`'s stale value (left over from before the query
changed) simply never matches any tick's index and is never read; the accurate value only actually
gets used for the one tick a real commit just revealed — an O(1) reuse of work already done, not an
O(matches) cost added anywhere.

## Gutter ticks are clickable

Requested directly by the user, alongside the tick-position fix above: click a tick, jump to that
match (FR-27) — the natural complement to a minimap-style indicator that otherwise only ever pointed
*at* content without being interactive itself. `goTo()`'s "reveal + update count + re-render gutter"
sequence was pulled into a shared `commitToIndex(index)` used by both `goTo()` (Enter/Search
button/Next/Prev, relative navigation) and a tick's own click handler (jump straight to a specific
absolute index) — the two are the same kind of explicit commit in FR-19's sense, just reached by a
different input.

`.ts-match-gutter`'s CSS deliberately keeps `pointer-events: none` (so the rest of the strip stays
click-through to the textarea/its native scrollbar underneath, its original design intent) —
`.ts-match-tick` overrides that per-element with `pointer-events: auto`, the standard way to carve out
an interactive child from a click-through parent. Ticks are rebuilt from scratch on every
`renderGutter()` call (`gutter.textContent = ''` then re-append), so click listeners never accumulate
or go stale across re-renders — same DOM-replacement pattern this file already relied on elsewhere.

## The placeholder is now always a combined example

Original design (FR-7 as first shipped): the input's `placeholder` was the literal word `"Search"`
with the Regex toggle off, swapping to `config.examplePattern` only once the toggle was checked. A
real user report against the shipped build: outside Regex mode the placeholder wasn't an example of
anything, and a first-time user has no way to discover regex is even an option without first finding
and checking the small `.*` toggle — the one place the user explicitly asked for an example to live.

Revised: `updatePlaceholder()` now renders one combined string, unconditionally — a plain-text example
plus `config.examplePattern` — shown regardless of the Regex toggle's state. The toggle itself is
unaffected (it still controls how the *actual query* compiles, FR-5); only the placeholder text
changed. `regexCheckbox`'s `'change'` listener no longer calls `updatePlaceholder()` at all, since the
placeholder no longer depends on that state.

## A manual selection is also a pause condition

A real user report: pressing Ctrl+A (select all) immediately followed by Ctrl+C (copy) on a panel
that was still actively streaming (its "Use" checkbox on) copied nothing, or stale/wrong content.
Root cause: `shouldAutoScrollToBottom()` (and therefore `appendLogPanelLine()`'s FR-21
scrollTop/selection preservation) only ever considered two pause conditions — scrolled away from the
bottom (FR-1/FR-2) and an active search query (FR-3) — neither of which is true for the ordinary case
of a user sitting at the bottom of a panel and just selecting some of its text to copy. Without a
third pause condition, the very next incoming line's `appendLogPanelLine()` call took the "not
paused" branch, which does **not** restore selection after its own `el.value = next` reassignment —
silently collapsing whatever the user had just selected back to a caret, often within milliseconds
for a high-frequency source like per-video-frame ONVIF metadata. Ctrl+C then had nothing meaningful
left to copy.

Fixed (FR-26) by tracking `hasManualSelection` via a `select` event listener on the target — the
native event a `<textarea>`/`<input>` fires on every selection change, including a selection
collapsing back to a caret (so no separate "selection cleared" handling is needed) — and folding it
into `shouldAutoScrollToBottom()` alongside the existing two conditions. This required no changes to
`helpers.ts` at all: `appendLogPanelLine()`'s existing FR-21 preserve-scrollTop-and-selection logic
already keys entirely off `shouldAutoScrollToBottom(el.id)`, so a wider set of reasons for that
function to return `false` automatically extends to every caller for free. As a side effect, this also
means content stops shifting under a manual selection for the same reason it stops shifting under a
search (FR-25's higher paused-trim ceiling) — judged correct, not just incidental: a user mid-selection
is exactly as "actively viewing a fixed position" as a user mid-search.

## `notifyContentChanged()` is throttled

A real user report, the most severe of the five: the browser slowing down and eventually crashing
while a search stayed active against a busy panel (ONVIF metadata, one frame per video frame). The
first hypothesis — the buffer-size cap itself (`LOG_PANEL_PAUSED_MAX_CHARS`, FR-25) being
insufficient/leaking — didn't hold up: that cap is a hard, already-verified bound. The actual cause was
a compounding **rate** problem, not a **size** problem: `notifyContentChanged()` (called
unconditionally on every single appended line, by `scrollbottom()`/`scrollbottomrtsp()`/
`scrollbottomonvif()`) ran `runSearch(true)` synchronously every time — an O(buffer size) regex scan
over the entire target value (`findMatchingLines()`) plus a full gutter DOM rebuild
(`renderGutter()`). While an active search is running (FR-3 already forces "paused"), FR-25 lets that
buffer grow up to `LOG_PANEL_PAUSED_MAX_CHARS` (2,000,000 characters) specifically so content stops
shifting under the user — but that same growth means each subsequent frame's O(buffer size) rescan
got more expensive than the last, and for a per-video-frame source this rescan was re-running dozens
of times per second, each one now against a multi-megabyte string. The two fixes (FR-25's higher cap,
and this file's own earlier work) had each independently made sense in isolation but combined into
exactly the "browser slows down and crashes" symptom reported.

Fixed (FR-29) by throttling the actual recompute, not the notification itself:
`notifyContentChanged()` still gets called on every append (cheap — checking a `null` timer and an
`isSearchActive()` string comparison), but the real `runSearch(true)` work only actually runs once per
`NOTIFY_CONTENT_CHANGED_THROTTLE_MS` (500ms) — a plain "schedule once, ignore further calls until the
timer fires" coalescing pattern, not a full debounce-with-reset (a debounce that keeps pushing its
deadline out on every call could, in principle, never fire at all against a truly continuous stream;
this guarantees a refresh at least every 500ms). The up-to-500ms staleness this introduces between a
new line arriving and an active search's match count/gutter reflecting it is imperceptible to a human
reading text, and doesn't affect `appendLogPanelLine()`'s own scrollTop/selection preservation (FR-21)
or trim-deferral (FR-25) at all — both are keyed off `shouldAutoScrollToBottom()`, which is a plain
synchronous read of already-tracked booleans, untouched by this throttle.

## Keeping an active search in sync with newly-appended content

The search input's own `'input'` event only fires when the user *types*, not when the target
`<textarea>`'s content changes from elsewhere (every real log line — `changedebug()`/
`changertsp()`/`changeonvif()`, and `videoControl.ts`'s `onError()`). Without a hook, an active
search would silently go stale the moment a new log line arrived: the match list/count/gutter would
keep reflecting the text as it was when the query was last typed, not the panel's current content —
worst case, `revealMatch()`'s stored `{start, end}` offsets from a previous match could point at the
*wrong* text entirely once `appendLogPanelLine()`'s FR-12.7 trimming shifts every offset by dropping
whole lines from the front.

`notifyContentChanged(targetId)` (FR-18) closes this gap: the three existing FR-12.3/12.4
`scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()` choke points (already called on every
append, already the mechanism the auto-scroll-pause gate hooks into) call it unconditionally, before
their own auto-scroll gating — so a stale search gets refreshed regardless of whether that particular
append also happens to auto-scroll (subject to FR-29's throttling — see "`notifyContentChanged()` is
throttled" below — for how often the refresh actually runs against a high-frequency source). The refresh itself never calls
`revealMatch()` (see `runSearch()`'s `preserveIndex` parameter) — it recomputes matches and tries to keep
pointing at the same logical line **by its original start offset**, but never moves the target's own
scroll position or selection, so a log line arriving elsewhere on the page never yanks the view out
from under a user who's mid-search. `#result` (Discovery) has no such call site to hook into at all
— `socket.ts`'s `displayResult()`/`logStatus()` are reused unmodified from `src/shared/`
(PRD.md's Non-Goals) — so an active search there can go stale against newly-arrived discovery
results; documented as a known, accepted gap rather than forking `socket.ts` just for this. *(Closed in `src/shared-v2/` by `docs/window-ui/` FR-12.10, v1.9.)*

## Idempotency

Guarded by a `data-textarea-search-mounted` attribute on the container, same convention as
switch/disclosure. Unlike those two, a second call doesn't just skip re-wiring and still return a
freshly-built controller — it returns the *original* controller object from the module-level
registry, since a second, disconnected controller would silently stop being the one `helpers.ts`'s
`shouldAutoScrollToBottom()` calls consult.

## Archive search: composed via a callback, not a direct import

`textarea-search.ts` never imports `../log-archive-component/`'s `log-archive.ts` directly — it
takes an optional `onSearchArchive` callback instead, supplied by whichever caller happens to have
also mounted a `LogArchiveController` for the same `targetId` (`debugPanels.ts`). Same loosely-
coupled composition pattern this codebase already uses for `mountDisclosure()`/`mountTextareaSearch()`
themselves (two sibling components wired together by the caller, not one importing the other) —
`textarea-search.ts` stays usable (and testable) with no log-archive component mounted at all, and
`log-archive.ts` has no reason to know `textarea-search.ts` exists.

Results render in the SAME container (`#..._search`) as the live search UI, under the count/buttons
row, but are intentionally inert with respect to everything else in this file: `goTo()` (the only
place that calls `revealMatch()`) never inspects `onSearchArchive`'s results, and the results list
never gets a gutter tick or a Prev/Next stop. The reasoning is the same as FR-19's deferred reveal —
a `<textarea>`'s selection/scrollTop is a real, single piece of state to fight over; a plain read-only
list sidesteps that entirely for content that was never in the target to begin with.

FR-23's `goTo()` decoupling (an archive search fires even with zero LIVE matches) exists because the
two match sets are frequently disjoint by design — content old enough to have been trimmed out of
the live 100,000-character window (and thus only findable via the archive) is, almost by definition,
no longer present in the live target at all.

## Components (Files)

- `src/component/textarea-search/textarea-search.ts` — `mountTextareaSearch()`,
  `shouldAutoScrollToBottom()`, `notifyContentChanged()`, types, `TextareaSearchController`. Also
  wraps the target `<textarea>` in a new `.ts-textarea-wrap` element (moving it, never touching its
  id/attributes/value) to give the `.ts-match-gutter` overlay a positioning context.
- `src/component/textarea-search/textarea-search.css` — `.ts-search`/`.ts-search-input`/
  `.ts-search-toggle-label`/`.ts-search-count`/`.ts-textarea-wrap`/`.ts-match-gutter`/
  `.ts-match-tick`(`-current`)/`.ts-archive-results`(`-item`/`-note`) rules; relies on `window.css`'s
  global `input`/`button` rules for base look. `.ts-search-button` (the Search button, FR-20) has no
  rules of its own here — it looks like Prev/Next, styled entirely by that same global `button` rule.
  `.ts-match-tick` sets `pointer-events: auto; cursor: pointer;` (FR-27), overriding
  `.ts-match-gutter`'s own `pointer-events: none`.
- `src/shared-v2/window.html` — the four `<div id="..._search">` mount points, one per log panel,
  plus the `<link rel="stylesheet" href="css/textarea-search.css">` tag.
- `src/shared-v2/modules/debugPanels.ts` — the four `mountTextareaSearch()` calls, alongside the
  existing `mountDisclosure()` calls; each passed `../log-archive-component/`'s
  `LogArchiveController.searchArchive` as `onSearchArchive`.
- `src/shared-v2/modules/helpers.ts` — `scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()`
  gated on `shouldAutoScrollToBottom()`, each also calling `notifyContentChanged()` unconditionally;
  `appendLogPanelLine()` preserves `scrollTop`/selection around its own `.value =` reassignment
  whenever `shouldAutoScrollToBottom(el.id)` is false (FR-21).
- `src/component/disclosure/disclosure.css` — unrelated, independent fix bundled into the same
  change: `.disclosure-chevron { order: 1; }` so the chevron always renders rightmost in the
  summary row, regardless of DOM order relative to header controls.
- `scripts/build.js` — `buildSharedV2()` copies `textarea-search.css` into
  `dist/shared-v2-preview/css/`, and its final overwrite loop propagates that same file into
  `dist/chrome-extension/`/`dist/nodejs/examples/public/`'s `css/` — same pattern as
  `split-layout.css`/`calendar.css`/`event-timeline.css`.
