# Log panels, search in them, log files

Part of the project memory; the index is [`MEMORY.md`](../../MEMORY.md).

## Disclosure component: native `<details>`/`<summary>` chosen over a hand-rolled `aria-expanded` widget

Added `src/component/disclosure/` (`mountDisclosure()`) to make the Debug Information/Discovery/
RTSP log panels in `window.html` collapsible — see `docs/disclosure-component/` (MRD/PRD/SRS/
DESIGN/TC) for the full design.

**Built on native `<details>`/`<summary>`, not a custom `aria-expanded` button + CSS toggle.** The
browser already provides open/close, `Enter`/`Space` keyboard activation, and correct
expanded/collapsed semantics for free — reinventing that with a `<button aria-expanded>` + a
manually toggled content `<div>` would mean hand-writing all of it, purely to end up with the exact
same behavior the native element already has. This extension only targets evergreen Chrome/Edge
(`README.md`), so there's no compatibility reason not to rely on `<details>`. The only real problem
`mountDisclosure()` has to solve in JS is that `<summary>`'s native click-to-toggle activates on
*any* bubbling click, so an interactive control placed inside it (Debug Information's "Use"
checkbox / "Clear" button) would otherwise also collapse/expand the panel as a side effect of being
clicked — fixed with one `event.stopPropagation()` per named header control.

**Non-obvious part of that fix**: `#use_debug`'s checkbox is *nested inside* its own `<label
for="use_debug">`, not a sibling the label points at. Clicking the label's "Use" text fires a click
on the `<label>` element itself, which bubbles independently of the synthetic click the browser
separately dispatches on the checkbox — guarding only the checkbox's own click would still let the
label-text click through and toggle the panel. `guardHeaderControlClick()` walks up via
`closest('label')` and guards that ancestor instead when one exists, falling back to the control
itself otherwise (the case for `#clear_debug`, a plain unwrapped `<button>`).

**Two UX decisions confirmed with the user before building** (AskUserQuestion, matching the same
approach used for the switch component): all three panels **start collapsed** (they're diagnostic/
log output, not needed on every page load), and collapsed/expanded state is **not persisted**
across reloads — this codebase has no existing precedent for persisting this kind of UI-only
convenience state (contrast `#auto_discovery_toggle`, which persists to `chrome.storage.local`
because it's a functional setting, not a UI convenience), so not adding one here keeps the
component's behavior simple and matches the rest of the page.

Progressive enhancement, same convention as `src/component/switch/`: `mountDisclosure()` never
generates the `<details>`/`<summary>`/content markup, only sets initial `open` state and wires the
two optional header-control guards — `#debug`/`#result`/`#rtsp` and `#use_debug`/`#clear_debug`
kept their exact ids and only moved position in the DOM, so every pre-existing
`document.getElementById(...)` call site in `window.ts` needed zero changes.

## The ~9GB "VideoTagPlayer leak" was the page's own log panels: `el.value = el.value + data` with no cap, fed one ONVIF XML frame per video frame

Reported directly by the user as "VideoTagPlayer.ts 를 사용한 장기 재생 동작중에 브라우저 작업관리자에서
… 9GB", i.e. attributed to the player library — reasonable, since the `rtsp-over-websocket` sibling repo
had just spent a full day fixing real leaks there (its `MEMORY.md` has that story). But by then every
queue in that player was already capped and MSE bounds its own `SourceBuffer`, and a V8 heap leak
would have OOM-crashed the tab long before 9GB. Nine gigabytes of *renderer* memory that grows with
elapsed time, on a page whose player side is bounded, points at native/DOM-side text, not JS objects.

**The mechanism.** `helpers.ts`'s `changedebug()`/`changertsp()`/`changeonvif()` and
`videoControl.ts`'s `onError()` all appended by `el.value = el.value + data + '\r\n'`. Nothing ever
trimmed: `<textarea maxlength="5000">` limits *typed* input only, and the `input` listener that
truncated to `maxLength` fires only on user edits — programmatic `.value` assignment bypasses both.
Every append also re-copies the entire string, so the main thread degrades as the value grows
(consistent with the earlier "playback stutters once memory passes ~1GB" reports). The dominant feed
is `#onvif_info`: the player's `meta` event fires once per ONVIF metadata frame — one per *video*
frame on a Wisenet camera with analytics on — and `onmeta()` appends the whole XML, `beautifyXml()`-
expanded, with `#use_onvif` checked by default. Kilobytes per frame × frames per second × hours.

**Why it surfaced when it did.** The append pattern is as old as the page (`src/shared/` has it too),
but `meta` events only started flowing on 2026-09-04: `@melchi45/rtsp-over-websocket`'s
`onRTSPOverWebSocketMeta()` used to require *both* `.json` and `.xml` before dispatching, and this page
never populates `.json`, so every frame was silently dropped until that `&&` became `||` (b546545) —
the same day the ONVIF Information panel (v1.60/v1.61) was added. The user's leak reports started right
after. A dormant unbounded append became live the moment its feed was switched on.

**The fix** (`src/shared-v2/` only): one `appendLogPanelLine(el, data)` in `helpers.ts`, used by all
four append sites, capped at `LOG_PANEL_MAX_CHARS` (100,000 chars) and trimmed from the front at a
line boundary so the oldest visible line is whole. `maxlength`/`input` listeners left alone (typed-
input behavior stays legacy-identical). SRS FR-12.7, DESIGN v1.68 deviation, TC-54 (new page only).

**How to apply**: when a leak is reported "in component X", first ask whether X can even *hold* that
much — a bounded component can't produce an unbounded curve, and a JS-heap leak can't reach 9GB
without an OOM. Then look at what X *emits* and who accumulates it: per-frame events (`timestamp`,
`meta`, `statistics`) are the highest-rate feeds on the page, and any textarea/DOM/array they land in
without a cap is the leak, regardless of which component's name is on the bug. Also: `maxlength` is
not a cap on `.value`.

---

## `textarea-search`'s `revealMatch()` calling `target.focus()` would have broken typing in its own search input — caught before shipping, not by a user report

Written 2026-09-16 while implementing `src/component/textarea-search/`'s search bar
(`docs/textarea-search-component/`). The first version called `target.focus({ preventScroll: true
})` right before `target.setSelectionRange(...)` in `revealMatch()`, reasoning that the native
textarea selection only renders in its vivid "active" color while the element has focus. Missed
until a design-doc review pass (not testing): `revealMatch()` runs on **every keystroke** in the
search `<input>` itself, via `runSearch()`'s `input` event listener — so focusing the target
`<textarea>` on every match would immediately steal focus back out of the search input the user is
actively typing into, meaning only the *first* character of any query could ever be typed before
focus jumped away. This would have shipped as "the search box is broken, you can only type one
letter" had it reached real use. Fix: dropped the `.focus()` call entirely —
`setSelectionRange()` still sets/shows the selection without moving focus (rendered in the
browser's own muted "inactive selection" color when unfocused, still clearly visible), which is
also the more correct behavior anyway (the user's focus should stay wherever *they* put it, not
wherever the script last selected something).

**How to apply**: any DOM method that can move focus (`.focus()`, sometimes `.select()`/`.click()`
on a different element) called from inside a handler that itself runs while another element likely
has focus (an `input`/`keydown` listener on a text field, in particular) needs a second look before
shipping — trace whether calling it would blur the field the user is presumably mid-interaction
with. This class of bug is easy to write (each piece looks locally correct) and easy to miss without
either tracing the actual call chain by hand or interactively trying to type more than one character.

## Setting `.value` on a focused `<textarea>` can silently reset its own `scrollTop`/selection — a gating flag that only guards a SEPARATE explicit scroll assignment does not prevent this

Found 2026-09-16, reported by the user as "the scroll doesn't stop" against
`src/component/textarea-search/`'s sticky-scroll-pause feature, right after the previous
`target.focus()` entry (above) was fixed — turned out to be a *second*, independent bug behind the
same symptom, not a re-occurrence of the first one. `helpers.ts`'s `scrollbottom()` correctly skips
its own explicit `psconsole.scrollTop = psconsole.scrollHeight - psconsole.clientHeight` line
whenever `shouldAutoScrollToBottom()` is false — but `appendLogPanelLine()`'s own, separate
`el.value = next` assignment (which ALWAYS runs, unconditionally, one line earlier) can itself reset
the element's scrollTop/selection as a native browser side effect, most reliably reproduced while
the element currently has focus (e.g. the user clicked directly into the panel to read/select some
text). The gating flag was never in a position to prevent this — it only ever guarded one specific,
separate line of code, not every possible way the browser might move the view.

**How to apply**: when adding a "pause/skip this explicit scroll-to-bottom" gate around ONE
assignment, check whether anything ELSE in the same code path (especially any earlier `.value =`/
`.innerHTML =`/similar bulk-content reassignment on the same focusable element) has its own,
independent potential to move scroll position or selection as a native side effect — a flag that
correctly gates the assignment you added it for can still leave the bug fully intact if the browser
itself resets things one line earlier for an unrelated reason. Reproducing this kind of bug reliably
during testing may specifically require the element to have focus (an unfocused element didn't
reproduce it in this codebase's own Playwright testing) — don't conclude "not reproducible" from an
unfocused-only test pass.

## File System Access API (`showDirectoryPicker`/`showSaveFilePicker`) works fine from this extension's `window.html` — verified, not assumed

Researched 2026-09-16 while building `docs/log-archive-component/`, since the user directly asked
whether it works in the extension (not just the nodejs page). Confirmed via web search (Chrome for
Developers docs, Chromium issue 40240444): both pickers work from extension pages; the one documented
failure (`showDirectoryPicker()`) is specific to extension **popups** (`manifest.json`'s
`default_popup`), which this extension doesn't use for `window.html` — it's opened via
`chrome.windows.create()` (a real, separate browser window), confirmed in `background.ts`. No
`manifest.json` `permissions`/`host_permissions` entry is needed either — it's a standard Web
Platform API gated by secure-context + user-activation, not a `chrome.*` extension API.

**How to apply**: don't assume a browser API "probably doesn't work in an extension" or "probably
needs a manifest permission" without checking — extension **pages** (options pages, `window.html`-
style separate windows, side panels) behave like ordinary web pages for most Web Platform APIs; the
real gotchas tend to be specific to service workers (no window context at all) or popups (too
short-lived/constrained for some multi-step flows like directory pickers). Check which of those
categories actually applies before ruling an API out.

## `rotate()`'s own-file guard (`writtenLength > 0`) means the write that CROSSES the threshold is never the one that rotates — the NEXT write is

Noted 2026-09-16 while writing `log-archive.ts`'s Playwright coverage: a naive test that writes one
chunk larger than the rotation threshold and then checks for a second file will fail, because
`flush()` only rotates when `entry.writtenLength > 0` (i.e. the CURRENT file has already received at
least one prior write) AND the incoming chunk would push it over — a single oversized first write to
a brand-new, empty file is deliberately never itself a rotation trigger (see `log-archive.ts`'s own
comment on why: rotating an empty file before it ever receives content achieves nothing). Testing
rotation for real needs at least two separate flushes: one to establish `writtenLength > 0` (even if
that first write alone already exceeds the threshold), and a second, separate one to actually trigger
the rotate.

**How to apply**: when testing or reasoning about this rotation logic, remember the threshold check
is evaluated *before* each write using the file's state *before* that write — "the file is now over
the threshold" and "the file rotates" are not the same event; rotation always happens on the write
*after* the one that pushed it over.

## "Scrolling doesn't reach the match" was actually TWO more bugs, not a re-occurrence of the earlier scroll-preservation fix — moving an element's own internal scrollTop does nothing if the element itself isn't visible on the page

Found 2026-09-16, reported directly by the user as still not being able to reach a revealed search
match after the earlier `appendLogPanelLine()` scroll-preservation fix (`MEMORY.md`'s own entry just
above) had already shipped — a *different* root cause, easy to conflate with that earlier one since
the symptom sounded identical at first ("scroll doesn't work"). The user's own framing turned out to
be the key: they described it as the textarea's scroll "freezing the page's scroll" and explicitly
asked to treat the two as separate concerns. Two real, previously-unfound bugs in
`textarea-search.ts`'s `revealMatch()`:

1. It only ever set `target.scrollTop` (the textarea's OWN internal scroll position) — it never
   checked whether the *panel itself* was currently visible within the page's own scroll chain
   (`.disclosure-content` → `#control-panel` → the window). If the panel was scrolled out of view,
   moving only its internal scroll was completely invisible to the user — no different from doing
   nothing at all from their perspective.
2. Independently, the internal scrollTop calculation itself (`lineIndex × lineHeight`) assumed every
   `\n`-delimited logical line renders as exactly one row — false for any line long enough to wrap
   (common for `fastJsonStringfy()`-serialized debug entries), so even when the panel WAS visible,
   the computed position could be meaningfully off whenever wrapped content preceded the match.

Fixed with `target.scrollIntoView({block:'nearest', inline:'nearest'})` (page-level, run first, never
touches the target's own scrollTop so it can't conflict with step 2) plus a hidden-mirror-`<div>`
"textarea caret position" measurement (`measureOffsetTop()`) replacing the naive line-count math.

**How to apply**: "the element's own internal scroll" and "is the element visible on the page at
all" are two completely independent concerns for ANY nested-scrollable UI (not just this textarea) —
fixing/testing one in isolation, as the earlier `appendLogPanelLine()` fix did, can leave the other
completely broken while looking like the same bug from a user's description alone. When a user
reports "scroll doesn't work" a second time after a scroll-related fix already shipped, don't assume
it's the same bug recurring — re-derive which of these two categories (or a still-different third
one) actually explains the new report, especially if their own description hints at a different
mechanism (here: "it's freezing the page's scroll," not "it drifts/moves on its own"). Also: never
assume "1 logical line = 1 rendered row" for scroll-position math against a wrapping text container —
check for wrapping explicitly (or measure directly, as `measureOffsetTop()` now does) whenever lines
can be arbitrarily long.

## "Preserving scrollTop" is not enough if something ELSE keeps shifting the content underneath that fixed position — a THIRD distinct bug behind the same "scroll keeps moving" report

Found 2026-09-16, reported directly by the user as a revealed search match's gutter tick continuously
drifting upward, AFTER both the `scrollIntoView()` fix and the line-wrap-aware `measureOffsetTop()`
fix (the two entries directly above) had already shipped. A genuinely different, deeper bug from
either of those: `helpers.ts`'s `appendLogPanelLine()` trims old content off the FRONT of the buffer
once it exceeds `LOG_PANEL_MAX_CHARS` (100,000 characters) — this shifts the position of every
character AFTER the cut, including whatever the user currently has revealed via search. Even though
`scrollTop` itself was already being carefully preserved (an earlier fix in this same file's own
history), the TEXT actually shown at that fixed pixel position kept changing underneath the user as
trimming continued — a fixed `scrollTop` value with progressively different content behind it is
functionally indistinguishable from continuous scrolling, even though the `scrollTop` property itself
genuinely never changed. Worth noting: this exact risk had actually been *named* in this repo's own
docs before it was reported as a real bug (`docs/textarea-search-component/DESIGN.md`'s "Why
`appendLogPanelLine()` also needs to preserve scrollTop/selection" closing paragraph, written when the
scrollTop-preservation fix shipped) — but dismissed there as a "rare edge case" gated behind the
100,000-character threshold. In practice, for any panel receiving content at a real rate (ONVIF
metadata above all, one append per video frame), crossing that threshold takes seconds, not rarely —
the documented caveat was directionally correct but badly underestimated how often it would actually
fire.

**How to apply**: "preserving a numeric scroll/position property" and "the content at that position
staying stable" are two DIFFERENT guarantees — fixing the first doesn't automatically give you the
second if anything else in the same code path mutates the underlying data in a way that shifts
positions (here: trimming from the front of a string). When a user reports the same class of symptom
a second or third time after a scroll-related fix already shipped, don't assume incremental
resistance to the fix — actively look for a DIFFERENT mechanism that produces the identical visible
symptom, especially one the codebase's own prior comments may have already flagged and then
dismissed as unlikely; being named once is a strong hint it's worth re-checking under real load
rather than trusting the original probability estimate. Also: a numeric threshold-gated "rare edge
case" claim should itself be checked against the ACTUAL rate of whatever crosses that threshold in
practice (events/second × time), not assumed rare just because the threshold number sounds large.

## Raising a paused-content memory ceiling (to fix a correctness bug) silently reintroduced a performance/CPU symptom that LOOKED like the original memory leak

Found 2026-09-16, reported directly by the user from a live screenshot of the ONVIF Information panel
(actively streaming, a search in progress) as "the browser slows down and eventually crashes." The
immediately-preceding fix in this file (`LOG_PANEL_PAUSED_MAX_CHARS`, raising the paused-panel trim
ceiling from 100,000 to 2,000,000 characters, to stop content shifting under a revealed match) was
itself correct and is NOT what leaked — but it changed a precondition an unrelated piece of code had
implicitly relied on. `textarea-search.ts`'s `notifyContentChanged()` is called unconditionally on
EVERY appended line (`helpers.ts`'s `scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()`), and
ran its real work — a full `findMatchingLines()` regex scan over the ENTIRE target value plus a full
gutter DOM rebuild — synchronously, every single call. Against the old 100,000-char cap this was
cheap enough not to matter; once a paused/searching panel could grow to 2,000,000 chars, the exact
same per-append recompute got dramatically more expensive, AND kept running at the same
per-video-frame rate a busy ONVIF feed produces (potentially dozens of times per second) — a
compounding cost that scales with BOTH the new, larger buffer ceiling and the source's frame rate at
once. Fixed by throttling the actual recompute (not the notification call, which stays cheap/O(1)) to
at most once per 500ms — a "schedule once, ignore further calls until the timer fires" coalescing
pattern (`NOTIFY_CONTENT_CHANGED_THROTTLE_MS` in `textarea-search.ts`).

**How to apply**: when a memory-bound fix works by RAISING a size ceiling (rather than adding a cap
that didn't exist before), audit every OTHER piece of code that runs proportional to that same
buffer's size on every mutation — a per-append O(1) amortized cost against the old, smaller ceiling
can become a real, user-visible performance problem against the new, larger one, even though nothing
about that other code changed at all. A user report that sounds identical to a previously-fixed
memory leak ("browser slows down/crashes") is not necessarily the same bug recurring or the fix being
insufficient — profile/reason about what actually scales with the new ceiling before assuming the cap
itself is leaking; see also the "actively look for a DIFFERENT mechanism" lesson in the "Preserving
scrollTop is not enough..." entry above, same principle applied one level up the causal chain.

## A pause/"don't disturb" gate keyed only on scroll position and search-active state missed a THIRD real reason a user doesn't want content mutated out from under them: an active manual selection

Found 2026-09-16, reported directly by the user as Ctrl+A immediately followed by Ctrl+C copying
nothing/stale content while a log panel was actively streaming (its "Use" checkbox still checked).
`textarea-search.ts`'s `shouldAutoScrollToBottom()` — which `helpers.ts`'s `appendLogPanelLine()` also
consults to decide whether to preserve `scrollTop`/selection around its own `.value =` reassignment —
only ever considered two conditions: scrolled away from the bottom, and an active search query. Both
were false for the ordinary case of a user sitting at the bottom of a streaming panel and just
selecting text to copy — so the very next incoming line's `.value =` assignment silently collapsed
the selection back to a caret, often within milliseconds for a high-frequency source. Fixed by adding
a third condition, tracked via the target's native `select` event (`hasManualSelection`), folded into
the same `shouldAutoScrollToBottom()` check everything else already gated on — required zero changes
to `helpers.ts` itself, since its preserve-position logic already keyed entirely off that one function.

**How to apply**: when a component's "is the user actively engaged with this content right now" gate
is built from multiple OR'd conditions, each one discovered from a separate bug report over time
(here: scroll position, then search-active, now selection), treat that pattern itself as a signal —
audit whether there's a comprehensive underlying concept (something closer to "does the user have any
form of manual engagement with this element right now") rather than only patching the specific
symptom of whichever report just came in. A native DOM event that already exists for the exact state
you need (`select`, here) is worth checking for before inventing a custom polling/tracking mechanism.

## A THIRD, genuinely different root cause behind "ONVIF Information memory keeps climbing" — re-trimming the whole buffer on every single over-cap append, not a logical size leak

Found 2026-09-16, reported directly by the user AFTER both `LOG_PANEL_PAUSED_MAX_CHARS` (raising the
paused-panel trim ceiling) and `notifyContentChanged()`'s 500ms throttle (the two entries directly
above) had already shipped — memory kept climbing specifically while the ONVIF Information panel was
actively receiving data. Re-verified the cap itself still genuinely held (it did — this wasn't either
earlier fix silently regressing). The actual cause was in `helpers.ts`'s `appendLogPanelLine()`'s trim
*condition*, `if (next.length > cap)`: once a panel reaches its steady-state size (near-instant for a
per-video-frame source), one more appended line always pushes it back over `cap` again immediately —
so this condition is true on essentially **every single call**, meaning the full `el.value` read-back
+ `indexOf` boundary scan + `slice()` copy (each an O(buffer size) operation — up to 100,000 or, while
paused, 2,000,000 characters) ran on every single incoming frame, at whatever rate the camera sent
them. Not unbounded *reachable* memory (the logical content size was always correctly capped), but
sustained, high-frequency large-string churn — each trim flattens/copies a large string and
immediately produces the old one as garbage, fast enough to outpace how promptly the engine reclaims
it and a task manager reading reflects that back. Fixed with hysteresis: only actually trim once the
buffer exceeds `cap × 1.25` (not the instant it exceeds `cap`), but still trim back down to ~`cap`
when it does fire — same final bound, roughly a 10×-100× reduction in how often the expensive path
runs (`TRIM_HYSTERESIS_RATIO` in `helpers.ts`).

**How to apply**: this is the THIRD distinct root cause found behind the same-sounding "log panel
memory" report across this session (see the two entries above it) — each time, the *previous* fix's
correctness held up under re-verification, and the new report was a genuinely different mechanism
producing a similar-looking symptom. A capped/bounded buffer can still produce a "memory keeps
growing" symptom if something re-processes the ENTIRE buffer on every single mutation once it's near
its cap — check the *frequency* a bounded structure's own maintenance cost runs at, not just whether
the bound itself is correct, especially for a per-frame/high-frequency source where "every append"
means many times per second. This user explicitly asked for a *plan* before this fix (not an
immediate patch) — planned via `EnterPlanMode`/`ExitPlanMode`, including presenting the (rejected)
bigger alternative of decoupling the display from the retained buffer entirely, before implementing
the smaller, targeted hysteresis change. See `docs/textarea-search-component/DESIGN.md`'s "Trim
hysteresis: the cap itself was never the leak" for the full writeup.

## Three "how often" fixes in a row missed that the expensive thing ran on EVERY append — `<textarea>` as a value to rebuild vs. a buffer to splice

Found 2026-09-17, after the user asked for a fundamental review of log-panel memory rather than
another cap tweak. Three consecutive fixes had already shipped against "memory keeps climbing"
(`LOG_PANEL_PAUSED_MAX_CHARS`, `notifyContentChanged()` throttling, `TRIM_HYSTERESIS_RATIO`) and each
one was individually correct — but all three changed only *how often* something expensive ran, and
none touched what ran unconditionally on **every single append**: `el.value + data + '\r\n'` followed
by assigning the result back. That is a full read of the buffer into a JS string, a full copy, and a
full write back, whether or not anything was trimmed. With the paused ceiling at 2,000,000 characters
and one append per video frame, that is tens of megabytes per second of large-string garbage. The
hysteresis fix in particular looked like it should have helped and barely did, precisely because it
only gated the scan/slice, not the copy.

Rewritten to treat the element as a buffer to splice rather than a value to rebuild:
`el.setRangeText(line, textLength, textLength, 'preserve')` to append, `setRangeText('', 0, n,
'preserve')` to trim, with a small per-panel numeric record (total length + each retained line's
length) so the trim boundary never needs a buffer scan. Per-append cost drops from O(buffer) to
O(line).

Four things verified in a real browser with a throwaway probe BEFORE the rewrite, because this file's
own TC-54 entry is a standing reminder that assumed `<textarea>` spec behavior has bitten here
before: `setRangeText()` is **not** limited by the markup's `maxlength="5000"`; it fires **no**
`input` event (critical — `debugPanels.ts` has a listener that would have truncated every panel to
5,000 chars); `'preserve'` keeps an existing selection intact across the splice (which is now what
makes Ctrl+A/Ctrl+C survive incoming lines, replacing a manual save/restore that could not correct
for a front-trim); and `setRangeText('', 0, n)` front-trims exactly `n`.

The subtle one that would have silently reverted the whole optimization: **the inserted length must
be re-read from `el.textLength`, never assumed from the appended string's own `.length`.**
`beautifyXml()` joins ONVIF metadata with `\r\n` and the element collapses each to a single `\n`, so
assuming the pre-insert length drifts the accounting by one character per embedded newline on every
append — at which point the self-healing "accounting disagrees with reality, rebuild from a full
read" path fires *every single time*, turning the optimization back into exactly the full-buffer read
it replaced. Caught by self-review before running, and now covered by TC-36, which asserts **ordering**
(a drifted offset splices new frames into the middle of the buffer) rather than total length, since
length alone cannot detect it.

Also found while mapping the data paths: **`#result` had no ceiling at all.**
`src/shared/scripts/socket.ts`'s `logStatus()`/`displayResult()` write it with `value +=` directly
and that file is reused unmodified from `src/shared/` (a documented Non-Goal to fork), so it never
went through `appendLogPanelLine()` and grew for the life of the page. Bounded now by hooking the
`discover` event `socket.ts` already dispatches on `window`.

**How to apply**: when a performance fix "should have helped" and measurably didn't, check whether it
gated the *frequency* of a cost while leaving a second, unconditional instance of the same cost in
the hot path — three rounds were spent tuning trim frequency while the per-append full-buffer copy
sat untouched a few lines above it. More generally, for any DOM element with a large text value,
prefer the in-place mutation API (`setRangeText`) over read-modify-write on `.value`, and treat
"derived bookkeeping that mirrors DOM state" as needing a cheap authoritative cross-check
(`textLength`) rather than trusting arithmetic that assumes the DOM stored exactly what you handed
it.

## TID-A801 (192.168.44.33) "won't play": the ONVIF log panel froze the page (FR-12.8, 2026-12-14)

Not a connection problem (RTSP to .33 was fine). That camera emits one large ONVIF metadata frame
per video frame; `changeonvif()` → `appendLogPanelLine()` read `scrollTop` on every line and
`scrollbottomonvif()` read `scrollHeight` synchronously — each a forced layout of a ≤100k-char
textarea of wrapped XML. CPU profile (CDP `Profiler`, driven by Playwright against a throwaway Edge
Canary profile with the unpacked extension) put 22–41s of a 25–46s window there; turning ONVIF
"Use" off made it play at 30fps. A **collapsed** `<details>` didn't help: reading geometry still
lays out its content. Fix: read `scrollTop` only when paused; scroll-to-bottom once per
`requestAnimationFrame`, skipped while the panel is closed (caught up on `toggle`). Deferring the
scroll then exposed textarea-search FR-1 treating content-driven `scroll` events as a user scroll-up
(latching "paused", which re-enabled the per-line `scrollTop` read) — so FR-1 now requires recent
user input (wheel/touch/pointer/key) to pause. Profile the **dev** build (`build:shared-v2:dev`):
in the minified one, inlining attributed the whole cost to `scrollbottomonvif()` alone.

## Log dock: the four log panels moved under the video (2026-12-16)

Requested directly by the user (window-ui SRS FR-2.8). Non-obvious points:
- **Kept the `<details>`, didn't build a tab widget.** TC-23 (equivalence, both pages) and the
  log-archive tests click `#debug_disclosure summary`/`#onvif_disclosure summary` directly, so every
  summary must stay visible whichever panel is open. The open panel's *content* is absolutely
  positioned against `#log_dock` below the tab row; the `<details>` box itself stays a tab.
  `name="log-dock"` gives one-open-at-a-time for free, including `details.open = true` from script.
- **A textarea won't shrink from `rows="50"` with `flex-basis: auto`** inside that absolute box (stayed
  ~800 px in Chromium 153). And textarea-search wraps each textarea in `.ts-textarea-wrap`, so the
  wrapper must be the flex item (`flex: 1 1 0`) with the textarea at `height: 100%`.
- **Row mode now fits the video by height too** (`#video-panel` is a size container; `.video` width is
  `min(100%, (100cqh - 2px) * --video-aspect)`), set from `onResize()`. Width-only sizing let the video
  crowd out the dock. The player box still matches the video exactly — FR-2.6's no-letterbox rule.
- **Dock height is automatic until the user drags.** A fixed 320 px default in the narrow extension
  window left empty space around the width-limited video while the ONVIF log got 62 px (seen in Edge
  Canary against a real camera).
- `#stage` now holds the row split's `flex-basis` (was `#video-panel`); the persisted
  `wisenet-row-split-ratio` key is unchanged, so saved ratios carry over.
