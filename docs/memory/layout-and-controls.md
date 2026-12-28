# Page layout, connection card, switches, translation

Part of the project memory; the index is [`MEMORY.md`](../../MEMORY.md).

## Switch component: unifying 3 ad hoc toggle mechanisms into one, and why progressive enhancement was chosen

`window.html` had 5 switch-looking controls (dark mode, HTTP/HTTPS, Live/Playback, the Playback
1 Day/3 Month range, SUNAPI On/Off) built on 3 unrelated mechanisms that only happened to look
alike — a hand-rolled iOS-slider (`.theme-switch`), static `.segmented-toggle` radio/button
markup, and `segmentedToggle.ts`'s one checkbox-only helper. None of the three could express a
3+-option switch or a dot-instead-of-text option, and there was no single place to read the "how
does a switch work here" answer from. Replaced by `src/component/switch/`'s `mountSwitch()` — see
`docs/switch-component/` (MRD/PRD/SRS/DESIGN/TC) for the full spec.

Three implementation shapes were considered for the new component:

1. **A custom element** (`<ws-switch>`, `customElements.define`) — declarative, but would have
   meant rewriting every one of `window.ts`'s ~35 existing `.checked`/`:checked`/
   `classList.contains("active")` read/write sites across the 5 controls to go through a new
   element API instead, since a custom element normally owns and generates its own markup.
2. **A config-driven full-render function** (`renderSwitch(container, config): HTMLElement`) —
   same problem: generating fresh markup from a config object means the existing ids/names the
   ~35 call sites depend on would either need to be threaded through as more config, or the call
   sites would need to change to read the new function's return value instead.
3. **A progressive-enhancement function** (chosen) — mirrors what `segmentedToggle.ts` already did
   for its one case: `mountSwitch()` never generates a native `<input>`/`<button>`, only enhances
   whatever's already in the container (adding sibling labels/knob + CSS classes). Every original
   id/name/value attribute survives untouched, so all ~35 call sites needed **zero** changes.

The user explicitly asked for progressive enhancement over the other two, citing this exact
lowest-integration-risk reasoning, and asked for a **full migration** of all pre-existing switches
onto the new component rather than leaving them on the old mechanisms and only using
`mountSwitch()` for new call sites going forward — deliberately accepting the markup/CSS churn in
`window.html`/`window.css` in exchange for there being exactly one switch mechanism in this
codebase afterward, not four (three old + one new).

One non-obvious 5th control was found mid-migration: `#play_type_toggle` (Live/Playback) uses the
exact same `.segmented-toggle` CSS classes as HTTP/HTTPS but wasn't mentioned in the original ask
(which named 4 controls). Migrating it was necessary, not optional scope creep — removing the old
`.segmented-toggle*` CSS rules from `window.css` (superseded by `switch.css`) would have silently
unstyled it otherwise, since it depended on those same class names. **Lesson**: before deleting a
CSS class's rule block, grep the *whole* `window.html`/`window.ts` for every other element still
wearing that class, not just the elements the task description named — same "grep every reference
before deleting" lesson this file already records for element ids.

**Found in first real-world use (screenshot review), fixed same session**: the SUNAPI On/Off
switch was first mounted on `#sunapi_info` — the existing `.field` div that holds *both* the
`SUNAPI:` field-name `<label>` and the checkbox — instead of a dedicated wrapper around just the
checkbox. `mountSwitch()`'s `'segmented'` variant puts `border`/`border-radius: 999px`/`overflow:
hidden` on the whole container, so the field-name label ended up inside that rounded-pill border
too, rendering as two disjoint boxes instead of one clean pill (visibly different from HTTP/HTTPS
and Live/Playback, whose containers only ever held their own radios). Every other migrated control
already had a container scoped to just itself; SUNAPI didn't, and that mismatch wasn't visible from
reading the code — it only showed up once the page was actually rendered and screenshotted. Fixed
by adding `<div id="sunapi_toggle">` around just the checkbox, inside the existing `#sunapi_info`.
**Lesson**: `containerId` must be scoped to only the switch's own input(s), same requirement now
called out in `docs/switch-component/DESIGN.md` — and this class of CSS-scope bug is easy to miss
by reading markup/JS alone; a real render is what actually caught it here.

## `disabled` blocks user clicks, not a scripted `.checked` assignment — the HTTP/HTTPS lock's real bug

Locked `#http_type_toggle` to `document.location.protocol` outside the extension (previous entry-
adjacent session work) by setting `.checked` + `.disabled = true` once in `setupDevice()`. The user
reported the lock "seems reversed" — but on investigation the *initial* lock was correct; it just
silently broke the instant a discovered device was clicked. `discovery.ts`'s
`applyDiscoveredDeviceSelection()` (FR-2.5) re-syncs the radios to *that device's own* advertised
`http`/`https` (`row_data[5]`) on every selection, and `disabled` on a native `<input>` only prevents
*user* interaction (clicks) — it does nothing to stop a script from still assigning `.checked`
directly, which is exactly what that handler does. So selecting a device whose discovered protocol
happened to differ from the page's own scheme flipped the "locked" toggle right back, looking exactly
like a reversed/backwards lock even though the lock's own boolean logic was never wrong. Fixed by
guarding just those two lines with `if (IS_EXTENSION)` in `discovery.ts`.

Two lessons: (1) `element.disabled = true` is not a substitute for auditing every OTHER place that
writes to the same element's state — it only stops the one interaction path (direct user clicks) most
people think of first. (2) When a user says a fix "seems reversed," don't assume the comparison/
boolean logic itself is inverted — ask what sequence of actions they took; here the bug wasn't in the
lock's own condition at all, it was a second, unrelated code path re-asserting a different value
right after the correct one was already set.

**Follow-up**: the `discovery.ts` guard above turned out to only be the first of *two* places
re-asserting the radios, and fixing just it wasn't enough — the user retested with an exact repro
(`http://localhost:8080`, selecting a discovered `https://192.168.x.x/index.htm` camera on port 443)
and the toggle still flipped. The real, deeper trigger was one hop further down the event chain:
`applyDiscoveredDeviceSelection()` sets `player.port` to the device's own port; the player custom
element's own attribute setter for `"port"` dispatches a `'changeport'` event as a side effect
(unconditionally, regardless of extension/web — this comes from the vendored
`@melchi45/rtsp-over-websocket` library itself, not this app's code); `playerEvents.ts`'s
`onchangeport()` handles that by writing `player.https = (port === 443)`; setting `.https` on the
player triggers *its own* attribute setter, which dispatches `'changeprotocol'`; and
`onchangeprotocol()` (device.ts) is what actually flips the radios in response to *that*. None of this
touches `discovery.ts` at all — a fix scoped to that one file could never have caught it. Fixed by
also guarding `onchangeport()`'s `.https =` write (the real fix — this is what keeps the actual
outgoing connection scheme consistent with the lock, not just the radios' visible state) and, for
defense-in-depth, `onchangeprotocol()` itself.

Sharper version of the lesson above: when a value gets re-asserted through a chain of `.property =`
assignments that each trigger a custom element's own dispatch -> listener -> another `.property =`
assignment, "guard the place I see the wrong value appear" (`discovery.ts`, or later
`onchangeprotocol()`) finds the last stop in the chain, not necessarily the actual source. Tracing
which attribute setter in the *vendored library itself* fires which event was necessary here —
grepping the bundled `rtsp-over-websocket.esm.js` for `dispatch("changeport"`/`dispatch("changeprotocol"`
is what surfaced the `port === 443 -> .https` link, not anything visible from this app's own source
alone.

**Follow-up 2**: the user also asked for `#port` itself to get the same lock, explicitly distinguishing
intent from the extension case: in the extension, a selected device's own port stays the default
(unchanged); outside it, the port should default to `80`/`443` matching the locked scheme, not the
device's own advertised port. Extended `applyDiscoveredDeviceSelection()` (`discovery.ts`) with an
`IS_EXTENSION` ternary right where `row_data[3]` was previously used unconditionally.

## Mobile layout: `#left_panel`/`#right_panel`'s desktop 30/70 split doesn't fit a phone-width viewport

Requested directly by the user ("모바일에 맞게 레이아웃을 수정해야 합니다 ... 더 공간을 효율적으로
사용하는 레이아웃으로 수정해줘"), scoped after asking a clarifying question (`AskUserQuestion`) to
confirm the target was `src/shared-v2/`'s window UI and that the whole layout — not one specific
panel — was in scope.

`css/window.css`'s desktop layout (`#left_panel`/`#right_panel`, "Layout" section) pins both to a
fixed 30/70 `position: absolute` side-by-side split with a `#drag` resize handle. That split, plus
several fixed-`min-width` panels inside it, don't fit a phone-width viewport: 30% leaves the video a
sliver too narrow to read, and several controls areas either overflow uncontained or squeeze
illegibly. Added one `@media (max-width: 768px)` block each to `css/window.css`, `css/table.css`,
and `src/component/event-timeline/event-timeline.css` — CSS-only, no HTML/TS changes. Full rule list
in `docs/window-ui/DESIGN.md`'s new "Mobile layout" section (and the matching History entries there,
in `docs/window-ui/SRS.md` (new NFR-1), and in `docs/event-timeline-component/DESIGN.md`).

**Real bug found while verifying with a live Playwright screenshot at a 390px viewport (not just
reading the CSS): `#live_control`'s button group (Play/Stop/Pause/Resume/Download Img./Capture)
overflowed 132px past the viewport edge uncontained**, once `#left_panel`/`#right_panel` dropped
`overflow: auto` for `overflow: visible` (correct for the new stacked layout, but it stopped
clipping/scrolling anything that overflows within it). Root cause: `.field-row` already wraps its
`.field` children, but a single `.field` can itself contain a whole button group with no
`flex-wrap` of its own — fine on desktop where there's enough width, not at phone width. Fixed with
one more mobile-only rule, `.field { flex-wrap: wrap; }`, which fixes every such group at once
rather than special-casing `#live_control`. Confirmed fixed by re-screenshotting and checking
`document.documentElement.scrollWidth === document.documentElement.clientWidth` (390) both on the
default page and with SUNAPI on + Playback selected (the Calendar + Event Timeline row visible).

**Verified the equivalence suite's failures are pre-existing, not a regression**, before trusting a
first full run that showed 13 failures: `git stash`-ed just the 3 CSS files (reverting to the
pre-change baseline), rebuilt, and reran two of the failing spec files
(`session-device-profile.spec.ts`, `video-playback-audio.spec.ts`) — the identical 7 tests failed
with the exact same `#search_overlapped_id` timeout/"Target page ... closed" cascade, with zero CSS
changes in play (the `@media (max-width: 768px)` rules cannot fire at Playwright's default
1280×720 viewport regardless). Confirms these are a systemic pre-existing issue unrelated to this
change (most likely something upstream in the mock-SUNAPI flow — not investigated further, out of
scope for this change) rather than something this pass broke. `git stash pop` restored the mobile
CSS changes afterward.

See `docs/window-ui/DESIGN.md`'s new "Mobile layout" section for the full rule list.

## `#container`/`#left_panel`/`#right_panel`/`#drag` — dynamic aspect-ratio-driven split layout replacing the fixed 30/70 split (`src/shared-v2/` only)

Reported by the user as a plain bug first ("이 윈도우 사이즈가 변경되어도 초기값 그대로 입니다" —
the video panel's height stays at its initial value across a window resize). Root-caused via an
isolated Playwright repro (a minimal standalone HTML file, not the real app, to rule out interference
from a concurrently-running build in this same checkout — see below) before touching any real code:
`<rtsp-over-websocket>` sets `display: block` on itself once its own script runs, but never a
`width`/`height` — reasonable, since only the embedding page knows how much space it should get — and
nothing in `window.html`'s CSS gave it (or its `.video.sameRow` wrapper, whose own `height: auto`
rule sizes it to content instead of stretching) any explicit size either. The whole chain fell back
to the inner `<video>` tag's native UA-default box, a fixed size unrelated to and unresponsive to any
container/window resize — confirmed via the isolated repro (`hostComputedDisplay: "inline"` in a
naive version without the component's own `display:block`; in the real component, still a fixed
150px-class height with `display:block` present but no height anywhere in the cascade).

Before this diagnosis could turn into a fix, **the user interrupted mid-investigation and redirected
to a much larger, explicitly-specified feature** ("아니 씨발.. shared-v2의 window.html 와 window.js
만 봐...정확히 말할께" — stop, look only at shared-v2, here's the real spec): `#container` should
continuously switch between a row split (video left, Control UI right) and a column split (video top,
Control UI bottom) based on the page's own live aspect ratio at *any* size — not the existing fixed
`768px` viewport-width breakpoint — with `#drag` resizing horizontally in row mode / vertically in
column mode, and the two orientations' ratios remembered independently. Three genuinely ambiguous
design points were asked via `AskUserQuestion` rather than assumed: whether this replaces the
existing `<=768px` stacked-breakpoint mechanism entirely (yes) or coexists with it, the column mode's
default ratio (60:40 video:control — video larger, an explicit choice not derivable from anything
existing), and whether row/column ratios persist independently across orientation flips (yes) or
share one value.

**Explicit scope constraint, taken literally: `src/shared-v2/` only, nothing in `@melchi45/
rtsp-over-websocket` or `src/shared/`.** This ruled out the "obvious" component-level fix for the
original height bug (a `:host`-equivalent default size in `RTSPOverWebSocket.ts`'s own injected
CSS — moot anyway, since that component appends styles to `document.head` in light DOM, not a real
shadow root, so `:host` wouldn't even apply) and, more importantly, ruled out editing
`css/window.css`/`window.html`'s existing `#container`/`#left_panel`/`#right_panel`/`#drag` rules in
place — that file is re-exported unmodified from `src/shared/css/` and linked by *both* `window.html`s
(confirmed via `docs/window-ui/PRD.md`'s Non-Goals / `docs/window-ui/DESIGN.md`'s "module structure"),
so an in-place edit would have changed `src/shared/`'s own page too. Solved by adding a brand new,
`src/shared-v2/`-only stylesheet (`src/component/split-layout/split-layout.css`, linked from
`src/shared-v2/window.html` only, immediately after `css/window.css`'s own `<link>`) whose
plain-`#id`-selector rules win the cascade over `window.css`'s by document order alone (equal
specificity, later position — `<link>` stylesheets always apply in document order regardless of
fetch timing or the meaningless `async` attribute on `<link rel="stylesheet">`) — the same
"supersede via a later file, don't edit the shared one" pattern `event-timeline.css` already
established for the Playback timeline widget. `scripts/build.js`'s `buildSharedV2()` needed a new
explicit `copyFile()` for it in two places (the shared-v2-preview assembly, and the overwrite loop
onto `dist/chrome-extension/`/`dist/nodejs/examples/public/`) — a brand-new shared-v2-only asset,
unlike `switch.css`/`disclosure.css`, isn't reachable by any existing copy step.

**DOM restructuring: `#drag` moved out of `#right_panel` to be a real flex sibling.** The original
(`src/shared/window.html`-derived) markup nests `#drag` as `#right_panel`'s first child, positioned
to visually straddle the panel boundary via `margin-left: -3px` — only workable because
`#right_panel` was absolutely positioned with a known `left` edge. For a flexbox row/column layout,
`#drag` needed to be a genuine sibling of `#left_panel`/`#right_panel` under `#container` so its own
`flex-basis` (6px) directly *is* its visible width/height, no positioning hack required. Confirmed
safe before moving it: grepped all of `src/shared-v2/` for `left_panel`/`right_panel`/`#container`
references — only `discovery.ts` (the old drag handler itself, since removed) touched any of them, so
nothing else assumed `#drag`'s old nesting.

**Two independent state fields, one `applyRatio()` choke point.** `state.rowSplitRatio` (default 30,
matching the legacy 30/70 split) and `state.columnSplitRatio` (default 60, per the user's explicit
choice) are separate so an orientation flip never clobbers a ratio the user deliberately set in the
*other* orientation. Every place that changes the visible split — initial `setupSplitLayout()`,
`updateOrientation()`'s re-application on every flip, and the drag handler's live updates — goes
through one function (`applyRatio()`, sets `#left_panel.style.flexBasis`) rather than three
independent call sites, so there's exactly one path that could desync the displayed split from
`state`'s own numbers.

**Two small, deliberate improvements over a straight port of the legacy drag handler, not scope
creep — this was a full rewrite, not a port:** (1) `mousemove` instead of the legacy `mouseover` for
the document-level drag-follow listener — `mouseover` only re-fires on entering a *different*
element, so it followed a fast drag far less smoothly than continuous `mousemove` does; (2) the drag
ratio is now clamped to `[10%, 90%]` — the original had no bound at all, letting a fast drag fully
collapse either panel to 0%.

**Orientation detection via `ResizeObserver` on `#container`, not a `window` `resize` listener** —
`#container`'s own box can change size for reasons a `window`-level event wouldn't fire for at all
(an extension popup/side-panel resizing independently), and observing the actual element being
measured is the more direct signal regardless of the embedding context.

**Concurrent-editing hazard hit mid-investigation, not caused by this change**: this checkout was
being actively modified by another process at the same time (uncommitted changes to `package.json`,
several other `src/shared-v2/modules/*.ts` files, and `docs/window-ui/*.md` appeared mid-session,
turning out to be the ONVIF Information debug panel work from a parallel session) — a `dist/nodejs/`
rebuild triggered mid-diagnosis raced with that other process and left `dist/nodejs/examples/public/`
briefly deleted (a `rm -rf` + reassemble step from the OTHER process's own build, not this one)
between an initial health-check `curl` succeeding and a follow-up Playwright run failing with
`ENOENT`. Solved by switching the live-verification technique to a from-scratch, dependency-free
temporary HTML file (`/tmp/gmtfix/repro.html`) for the *initial* isolated diagnosis (proving the
"unstyled custom element" theory in complete isolation from the real build), then re-running
`node scripts/build.js node`/`shared-v2` once before the *final* verification against the real app —
worth remembering generally: when a file that was just confirmed to exist suddenly 404s/ENOENTs in a
shared checkout, suspect a concurrent build racing the filesystem before suspecting your own last
edit.

**Verified**: `npx tsc -p src/shared-v2/tsconfig.window.json --noEmit` clean. Live Playwright
verification against the real built app (not just the isolated repro) confirmed, in one continuous
run: landscape (1200×800) renders row-mode with the pre-existing ~30% split and `<rtsp-over-websocket>`
correctly tracking `#left_panel`'s own live width/height (the original reported bug — height no
longer stuck at its initial value); resizing to portrait (800×1200) flips to column-mode with a ~60%
split and the video on top; dragging `#drag` vertically in portrait mode changes the split live;
resizing back to landscape restores landscape's own *original* 30% ratio, not the ratio just set
while dragging in portrait — confirming the independent-per-orientation memory works exactly as
specified. (`<rtsp-over-websocket>` no longer *stretches* to fill `#left_panel`'s full box, though —
see the follow-up below, requested right after this verification.) See `docs/window-ui/DESIGN.md`'s
"FR-2.6: Dynamic split layout" section for the full design writeup, and `docs/window-ui/TC.md`'s
TC-48–TC-51.

### Follow-up, same feature, same day: video positioned (centered row / top-anchored column) instead of stretched to fill the panel

Requested directly by the user immediately after the above: `<rtsp-over-websocket>` should not simply
stretch to fill `#left_panel` — in row mode it should sit vertically centered within `#left_panel`'s
full height, and in column mode it should sit anchored to the top of its (now much shorter, full-
width) strip. Asked one clarifying question first (`AskUserQuestion`): since a full `width:100%;
height:100%` stretch leaves no slack space for "centered" vs. "top" to ever look different, did the
user want the video element itself to shrink to its own aspect ratio (creating slack space to
position within) rather than fill the panel? Confirmed yes.

**Implementation**: `.rtsp-over-websocket` dropped its `height: 100%` for `aspect-ratio: 16 / 9` (a
placeholder ratio, only relevant before any real stream connects) plus `width: 100%` (still tracks
`#left_panel`'s own live width). `.video`/`.video.sameRow` needed no override at all here — removed
the earlier `height: 100%` override entirely and let `window.css`'s own pre-existing `.video.sameRow
{ height: auto }` rule do the job unmodified, now that "auto" is exactly what's wanted (content-
driven height, not stretched). `#left_panel`'s own `align-items: center` (already there, needed for
nothing else) now has actual effect since its child no longer fills 100% height; a new
`#container.split-portrait #left_panel { align-items: flex-start; }` override handles column mode
(its own flex-direction is still row — only `#container`'s direction changes — so `align-items`
there is always the *vertical* cross-axis alignment regardless of `#container`'s orientation).

**Dynamic real-resolution wiring, not just a static guess.** `onResize()` (`videoControl.ts`) already
existed (wired to the player's own `'resize'` event, reporting real decoded width/height) but only
ever wrote inert `width`/`height` HTML attributes with no layout effect. Extended it to also set
`element.style.aspectRatio` — an inline style, so it overrides `split-layout.css`'s `16/9` placeholder
the moment a real stream connects, without needing to touch the CSS rule itself (cascade priority
alone handles it).

**Verified** via `getBoundingClientRect()` math, not just visual inspection: at 1200×800 (row mode),
the video's top gap and bottom gap within `#left_panel` were both exactly 299.3px (perfectly
centered); at 800×1200 (column mode), the top gap was 11.0px — exactly `#left_panel`'s own 10px
padding plus a fractional rounding pixel, i.e. flush against the top edge, not centered. `npx tsc`
clean; `npx playwright test tests/window-ui-equivalence/event-timeline.spec.ts` (all 6 tests) still
passes after this change too (see the environment-instability entry below for why an earlier attempt
at this same check looked like a regression when it wasn't).

### Follow-up, same feature, same day: a "regression" chased for over an hour turned out to be self-inflicted process/port contention, not a code bug

While verifying `tests/window-ui-equivalence/event-timeline.spec.ts` (the one spec using an unusually
tall Playwright viewport, `1280×2200`, specifically to avoid a documented nested-scroll auto-click
limitation — see that file's own top comment) against the new split layout, the *first* run showed
real-looking failures: `#channel` never became a `<select>`, with browser console logs showing
`net::ERR_ABORTED` on every SUNAPI request once Playback mode was selected. Swapping the same test's
viewport to landscape (`2200×1280`) made it pass instantly, which looked like strong, clean evidence
that column/portrait mode specifically broke something. It didn't, in the end — the real cause was
running the *diagnostic* commands themselves: repeated `node scripts/build.js shared-v2` rebuilds and
several overlapping `npx playwright test` invocations (some silently backgrounded when a Bash
tool-call's own timeout elapsed, without their child `webServer` processes — `tools/mock-sunapi-
server/`, two `tools/equivalence-test-server/` instances — necessarily terminating with them) left
multiple stale server processes fighting over the same ports (`EADDRINUSE` on 9101/9301, then later
`net::ERR_CONNECTION_REFUSED` once a diagnostic `pkill` killed a server Playwright's own
`reuseExistingServer: true` config was still relying on, out from under an in-progress test). Once
every stray `playwright`/`mock-sunapi-server`/`equivalence-test-server` process was killed and exactly
one clean, uninterrupted, back-to-back pair of runs was done (portrait then landscape, touching
*nothing* concurrently, letting Playwright's own `webServer` orchestration cold-start every server
itself) — both passed, and both took several minutes doing it (4.6 and 6.9 minutes respectively,
matching each other closely), confirming the earlier "landscape is fast, portrait is broken"
impression was itself an artifact of landscape's runs having reused already-warm servers from earlier
attempts while portrait's ran cold combined with active interference.

**How to apply**: in a test harness with its own long-lived `webServer` processes
(`reuseExistingServer: true` or equivalent), never manually kill/restart those processes while
diagnosing a *different* suspected bug, and never run a project rebuild concurrently with an
in-progress test run against that same `dist/` output — both were done here, repeatedly, while trying
to isolate what turned out to be a phantom orientation-specific bug. When a Bash tool call's own
timeout causes a long-running command to "move to background," verify its actual child processes
(`ps aux`, `lsof -i :<port>`) rather than trusting the tool's own reported exit code/output alone —
several of these background transitions here left real orphaned server processes with no visible
sign in the captured output at all (empty log, "exited with code 0" for what was actually still a
live detached process). When a suspected regression's evidence involves network-level failures
(`ERR_ABORTED`, `ERR_CONNECTION_REFUSED`, `EADDRINUSE`) rather than an application-level assertion
failure, suspect the test *environment* before the application code — and confirm by fully quiescing
every related process and re-running once, cleanly, rather than trusting a result gathered mid-chaos.

### Follow-up, same feature, same day: `#left_panel`/`#right_panel` renamed to `#video-panel`/`#control-panel` (`src/shared-v2/` only)

Requested directly by the user once the dynamic split layout feature itself was confirmed working —
a pure rename, no behavior change, scoped to `src/shared-v2/` per the same standing "don't touch
`src/shared/`" instruction that governed this whole feature. Safe to do as a clean rename specifically
*because* `split-layout.css` already fully overrides every property `css/window.css`'s own
`#left_panel`/`#right_panel` rules set (position, flex, min-width/height, margin, padding, overflow,
display, align-items — confirmed by re-reading `window.css`'s original rules side by side with
`split-layout.css` before renaming) — so once the ids no longer match anything in `window.css` for
`src/shared-v2/window.html`, nothing was silently lost; `window.css`'s own `#left_panel`/`#right_panel`
rules just become unreferenced-but-harmless for that tree, exactly like several other rules already
documented that way in `docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior".

Four files changed together: `window.html`'s two `id` attributes (plus a doc-comment), every selector
in `split-layout.css` (plus its header/inline comments), every `document.getElementById(...)` call
and doc-comment in `dynamicLayout.ts` (its local `leftPanel` variable renamed to `videoPanel` too, for
consistency with the new id it now holds), and the doc-comments in `state.ts`/`videoControl.ts` that
named the old id. `css/window.css` itself (the `src/shared/`-owned file) was correctly left completely
untouched — confirmed via a live Playwright check that `document.getElementById('left_panel')`/
`getElementById('right_panel')` both return `null` on the rebuilt `src/shared-v2/` page (the old ids
are genuinely gone, not just superseded), while `#video-panel`/`#control-panel`'s live behavior
(row/column split proportions, drag-resize, the centered/top-anchored video positioning from the
immediately preceding follow-up) measured pixel-identical to before the rename.

**Documentation**: went through `docs/window-ui/DESIGN.md`'s "FR-2.6: Dynamic split layout" section
paragraph by paragraph rather than a blind find-replace — several sentences there deliberately
describe `src/shared/`'s own still-unrenamed `#left_panel`/`#right_panel`, or describe *historical*
code (the now-deleted pre-`dynamicLayout.ts` drag handler, a debugging investigation from earlier in
this same day) that was accurate to the ids that existed *at that point in time* — those were left
alone; only the paragraphs describing `src/shared-v2/`'s current, live behavior were updated to the
new ids. Same care applied to `docs/window-ui/SRS.md`/`TC.md`: History-table rows describing prior
versions kept their original id names (accurate as of *that* version), only the live requirement text
and the FR-2.6 test cases (TC-48–TC-53) were updated.

**How to apply**: when a rename touches a file that's *shared* with another tree (here,
`css/window.css`, reused unmodified by `src/shared/`), renaming the id only in the tree-specific
markup/JS/CSS (never the shared file) is safe exactly when something else *already* fully
re-overrides every property the shared file's rule for that id would otherwise contribute — verify
that before renaming, not after. In a living design doc with a lot of accumulated history, a rename
sweep needs the same "is this describing current behavior or documenting what was true at a past
point" judgment call as any other edit — a mechanical find-replace across the whole file would have
silently rewritten historical debugging notes and version-specific History entries to claim ids that
didn't exist yet at the time being described.

### Follow-up, same feature, same day: column mode's gap / double-scrollbar bug — a ratio-based `#video-panel` fighting its own content's aspect ratio

Reported directly by the user with two screenshots from a real device session: a visible dark gap
between the (correctly top-aligned) video and the "CONTROL" section below it, and — described
separately, from a different window shape — "at certain ratios, two scrollbars appear or there's
empty space between the panels." Both turned out to be the same root cause.

**Root cause**: column mode's `#video-panel` still used the same JS-set `flex-basis` percentage
mechanism as row mode (a `state.columnSplitRatio`, default 60%) — a fixed share of `#container`'s
height, completely unrelated to the video's own aspect-ratio-driven height at whatever width
`#video-panel` actually had. Whenever the reserved percentage happened to exceed what the video
needed, the leftover was the reported gap (`#control-panel` starts only after the *reserved* space
ends, not after the video's actual content ends). Whenever it fell short, the video — whose width
stays `100%` and whose aspect ratio is fixed, neither of which shrinks just because the flex algorithm
compressed the containing box — didn't actually get smaller, it just no longer fit inside
`#video-panel`, triggering `#video-panel`'s own `overflow: auto`: the second scrollbar. Column mode
never had a structural reason for a user-adjustable ratio at all — unlike row mode, where the two
panels sit side by side and a centered video genuinely can have slack on either side of a
manually-chosen column width, column mode *stacks* them, so `#control-panel` starting immediately
where `#video-panel`'s real content ends is the only version of "correct" that exists.

**First attempt, corrected before shipping**: initially set `flex: 0 1 auto` (content-sized, but
shrinkable) on `#video-panel` for column mode, reasoning that shrink would handle any leftover overflow
gracefully. Live-tested across four real (viewport, aspect-ratio) combinations before considering it
done — a habit worth calling out explicitly, since it caught the same class of self-consistent-but-
wrong assumption bug that's bitten this session before (the ONVIF `Transformation` formula, way
earlier the same day): 3 of 4 cases still showed `#video-panel` with its own internal scroll active.
Root cause of *that*: `flex-shrink` compresses the flex item's own box, but does nothing to the
*content* inside it — the aspect-ratio'd video doesn't get shorter just because its container did, so
a shrunk `#video-panel` just showed the exact same video, now clipped/scrolling internally. Fixed by
switching to `flex-shrink: 0` (never shrink at all) — `#video-panel` is now unconditionally exactly the
video's own rendered size, full stop, which is what actually eliminates the internal scrollbar rather
than just resizing the box around a video that stays whatever size it always was.

**`flex-shrink: 0` alone reopened a different failure mode**: if `#video-panel` refuses to shrink and
the video's own height genuinely exceeds the viewport (a narrow window with a tall/portrait-oriented
video), the excess has to go *somewhere* — `html`/`body`'s shared `overflow: hidden` (`css/window.css`,
still correct for row mode's own stated reasoning) would otherwise clip it invisibly, with the rest of
the page unreachable. Fixed with `#container.split-portrait { overflow-y: auto; }` — `#container`
itself becomes the scrolling region for this one case, verified with a deliberately extreme 9:32
aspect ratio at 800×900: confirmed via `getComputedStyle` that `#container`'s own box height stayed
correctly clamped to the 900px viewport (did **not** grow to fit content, which is what a first,
mis-targeted test run at 300×400 appeared to show — that viewport's *width* was under `css/window.css`'s
own pre-existing, completely unrelated `768px` mobile breakpoint, which sets its own `html,body{height:
auto; overflow:auto}` and made the real column-mode CSS impossible to isolate; re-run at 800×900,
which avoids the mobile breakpoint while still being portrait, gave a clean, correct signal), while
`scrollHeight` correctly exceeded `clientHeight` and the video stayed reachable (non-zero rendered
height, confirmed after simulating a scroll) rather than clipped.

**`#drag` hidden in column mode, `state.columnSplitRatio` removed entirely.** Once `#video-panel` has
no adjustable ratio in column mode, a drag handle that no longer resizes anything would just be
confusing UI, not a feature worth preserving inertly — same precedent `css/window.css`'s own `<=768px`
breakpoint already set for hiding `#drag` once its split doesn't exist there either. The now-entirely-
unused `columnSplitRatio` state field and the drag handler's column-axis math were deleted rather than
left as dead code, per the project's own "don't add complexity beyond what's needed" convention — the
`mousemove` handler kept one small added guard (`state.splitOrientation !== 'row'` → return) for the
edge case of the window flipping to column mode while a row-mode drag is still physically in progress.

**Verified**: `npx tsc` clean. Live Playwright checks across the real device's 4:3 ratio, 16:9, and
several viewport width/height combinations all showed `gap: 0` (computed as
`#control-panel.getBoundingClientRect().top - #video-panel.getBoundingClientRect().bottom`, not just
"looks close" from a screenshot) and `#video-panel.scrollHeight === #video-panel.clientHeight` (no
internal scrollbar) in every case; row mode (drag, centered positioning, ratio memory) re-confirmed
unaffected by any of these column-mode-scoped changes.

**How to apply**: a JS-set percentage-of-container size and a CSS-`aspect-ratio`-driven content size
are two independent sources of truth for the same box's dimension — whenever both exist on the same
axis of the same element, they will eventually disagree, and the disagreement shows up as exactly this
class of bug (a gap when the reservation is generous, an overflow when it's stingy). The fix is never
"pick better default numbers" — it's recognizing that only one of the two should own that axis at all;
here, the video's own aspect ratio is the one authoritative source once a ratio-driven axis and a
content-driven axis end up stacked directly against each other with no room for both to be "right"
simultaneously. And as with the earlier `Transformation`-formula bug this session, a first fix that
merely *seems* to solve the reported symptom (content-sizing seemed obviously sufficient) still needs
live verification against the same numbers/cases that exposed the bug in the first place — the
gap disappeared immediately, but the double-scrollbar half of the same report was still there until
that verification pass actually caught it.

## `.field` only wrapped its own children below the 768px viewport breakpoint, not when `#right_panel` was narrowed via `#drag`

Reported directly by the user with a screenshot: `#live_control`'s buttons plus the dynamically-
created `#timestamp_date`/`#timestamp_time` pair (playback.ts's `updateTimestampReadout()`) stayed
in a fixed layout and overlapped neighboring controls when `#right_panel` was resized narrower via
the `#drag` handle — even though the browser window itself was well above 768px wide.

**Root cause.** `css/window.css`'s `.field-row` (line ~430) always had `flex-wrap: wrap`, but
`.field` itself (line ~437) only got `flex-wrap: wrap` inside the `@media (max-width: 768px)` block
— added earlier specifically so a wide `.field` (like `#live_control`'s button group) wouldn't
overflow a phone-width *viewport* (see that block's own removed comment). That fix implicitly
assumed a `.field` could only run out of room when the *viewport* narrowed. It can't: `#right_panel`
is absolutely positioned with a `width` the user drags directly (`#drag`, see architecture.md), so
its available width is independent of the viewport — dragging it narrower overflowed `.field`
exactly the same way a phone-width viewport used to, just without a media query to catch it.

**The fix**: moved `flex-wrap: wrap` onto the base `.field` rule (unconditional — harmless when
there's room, since it only visibly wraps once content doesn't fit) and removed the now-redundant
mobile-only override. One CSS file, so it applies to both `dist/` outputs and to `src/shared-v2/`
too (`css/window.css` lives under `src/shared/` and isn't one of the files `build:shared-v2`
overwrites). See docs/architecture.md's "Responsive layout" section.

**How to apply**: when a "doesn't reflow"/"overlaps" layout bug is scoped to "narrow viewport" in
existing CSS, check whether the *container* the affected element sits in can also be resized by
something other than the viewport (a drag handle, a split pane, a sidebar toggle) before assuming a
`@media` viewport query is the right tool — a container-relative overflow needs a container-
relative fix (unconditional flex-wrap here; a CSS container query would be the more targeted tool
if the wrap needed to differ by breakpoint rather than just "wrap once it doesn't fit").

## Column-mode scroll confined below the video — `#control-panel`'s own shrink/scroll silently absorbed all the overflow

Reported directly by the user with two screenshots: on a narrow, tall window (column/portrait split
mode), a tall `#control-panel` only showed a scrollbar for the strip below the video — the video
itself stayed pinned at the top, unreachable-by-scroll along with the rest of the page.

**Root cause.** `#container.split-portrait` has had `overflow-y: auto` since v1.65 specifically as a
"scroll the whole stack" fallback (see `docs/window-ui/DESIGN.md`'s FR-2.6 section) — but it never
actually engaged. `#control-panel`'s base rule (`flex: 1 1 auto; min-height: 0`, plus its own
`overflow-y: auto`) is unconditional, including in column mode. Since `#video-panel` is already
non-shrinking (`flex: 0 0 auto`, v1.65, for its own aspect-ratio reasons), `#control-panel` was the
*only* flex child left that could shrink — so the flex algorithm satisfied the column's total height
against `#container`'s box entirely by compressing `#control-panel` down to whatever room was left
below the video and scrolling *inside* it. `#container`'s own overflow only ever sees a box whose
children already fit perfectly (that's what shrinking accomplishes), so it never has anything to
scroll. The v1.65 design doc explicitly (and wrongly) called this "two independent scrollable
regions at different levels, not a conflict" — it hadn't accounted for one region always absorbing
100% of the overflow before the other ever saw any.

**The fix**: `#container.split-portrait #control-panel` now also gets `flex: 0 0 auto; overflow:
visible` — matching `#video-panel`'s own column-mode treatment. Neither child can shrink anymore, so
the column's real total height shows up at `#container`'s level (or, at narrow viewports where a
pre-existing unrelated `<=768px` media query hands `html`/`body` an `auto` height instead, at the
page level) exactly when it doesn't fit, and one scrollbar covers video + controls together. Row
mode's `#control-panel` (`flex: 1 1 auto`, its own internal scroll) is untouched — correct there, a
short video next to a tall control column should let the column scroll on its own.

**How to apply**: when a flex column has one non-shrinking sibling (sized by an aspect ratio, an
image, anything with `flex-shrink: 0`) and you want the *container's* overflow to be the thing that
engages when content doesn't fit, every *other* sibling needs `flex-shrink: 0` too (or equivalently
`overflow: visible` instead of its own `auto`) — a single shrinkable+scrollable sibling will always
volunteer to absorb 100% of the overflow itself before a container-level `overflow: auto` ever gets
a chance to see any of it. "The container has `overflow: auto`" is not sufficient evidence that it
will ever actually scroll; check whether anything inside it can shrink first.

## `#video-panel`'s size is locked to exactly the video element — never add UI inside it

Learned 2026-09-16 while planning `docs/settings-dashboard-component/`: the user's first request for
a new "Log" settings panel was to put it inside the left panel (`#video-panel`). `dynamicLayout.ts`'s
own comments (`applyLayout()`) state this panel's size must always be "exactly the video's own
aspect-ratio-driven height, never a fixed percentage of `#container`" — fixing a previously real,
user-reported gap/overflow bug (screenshot-verified at the time). Adding any new section inside
`#video-panel` grows its content size beyond just the video, which would very likely reintroduce that
exact bug. Caught by reading `dynamicLayout.ts`'s comments before implementing, not by testing — the
final design instead puts new page-level UI (`#app_header`) as a sibling of `#container` entirely,
outside its flex layout, and confirmed the settings content itself lives only in a modal, not a new
permanent panel anywhere in `#container`.

**How to apply**: before adding ANY new element inside `#video-panel` or `#control-panel`, read
`dynamicLayout.ts`'s own comments first — both panels have deliberate, bug-motivated sizing
constraints (`#video-panel`: locked to the video's own dimensions; `#control-panel`: the flexible
remainder) that new content can silently violate. New page-level chrome that isn't part of the video/
control split at all (headers, global modals) belongs OUTSIDE `#container`, not squeezed into either
side of it.

## Adding a new normal-flow sibling before a `height: 100%` element doesn't just "sit above it" — it silently overflows the fixed height and gets clipped, not scrolled

Found 2026-09-16 (reported by the user with a screenshot) while adding `#app_header` (the Settings
Dashboard's gear-icon header, `docs/settings-dashboard-component/`) as a new element before
`#container` in `window.html`. `window.css`'s `html, body { height: 100%; overflow: hidden; }` was
written when `#container` was the ONLY child of `body` — with a second, real-height sibling added
before it, `body`'s own fixed `100%` height doesn't automatically shrink to make room; the header
just adds its own height on top, and the combined box overflows `body`'s fixed height by exactly the
header's height. Because the overflow rule is `hidden`, not `auto`/`scroll`, this failure is
**silent** — no scrollbar appears to signal anything is cut off, the excess (here, the bottom of
`#control-panel` — worst case, the last panel, "ONVIF Information") is just gone from the rendered
page as if it were never there. Fixed by making `body` a column flex container
(`display: flex; flex-direction: column`) so the header (`flex: 0 0 auto`, content-sized) is
budgeted out of the fixed height first, and `#container` (`flex: 1 1 auto; min-height: 0`) claims
only whatever's genuinely left.

**How to apply**: `height: 100%` (or any fixed-height rule) plus `overflow: hidden` on a container is
only safe as long as its children's combined natural height never exceeds that fixed value — adding
a SECOND sibling to a container that previously had exactly one always needs this checked explicitly,
since the failure mode (silent clipping, no scrollbar, no console warning, no layout-obviously-broken
visual cue near the actual missing content since it just doesn't render at all) gives no signal that
anything went wrong short of a user noticing specific content is missing. When adding page-level
chrome (headers, toolbars) above an existing full-height layout, either make the new parent a flex/
grid container that budgets space explicitly (this fix), or switch the fixed-height rule to
`min-height` instead of `height` so it can grow to fit real content rather than clip it.

## Changing device/hostname/credentials kept connecting to the OLD camera (FR-4.11, 2026-12-14)

Reported: selecting 192.168.44.33 in the Discovery list after playing 192.168.44.32 (or editing
Hostname/Port/User/Password/Channel) still connected to .32. Two causes, neither visible from
`src/shared-v2/` alone:

- **`<rtsp-over-websocket>` caches its `StreamPlayer`.** `RTSPOverWebSocket.play()` builds
  `element.player` only when it is null, and `StreamPlayer`'s constructor captures the sunapiClient
  (RtspClient answers the RTSP 401 by asking THAT client's device to compute the digest via
  `security.cgi?msubmenu=digestauth`) and the `transportFactory`. Only a *non-null*
  `element.sunapiClient = …` assignment discards it; `= null` (device selection, SUNAPI Off) just
  detaches the element's SunapiManager, so the next Play kept using .32 for digest auth. Fix sets
  `element.player = null` directly (public field) — the same discard the library's own setter does.
  A cleaner fix would be the library's null branch discarding too; not done here because the library
  is a separate repo (`file:../rtsp-over-websocket`).
- **Nothing restarted a running stream**, and `initSunapiManager()` silently returned while
  `sunapiInitInFlight` — so a hostname edit made during the ~6-7-round-trip chain left SUNAPI bound to
  the old device. Now queued as one re-run (`state.sunapiInitRerunRequested`).

Behavior decided explicitly by the user (same day, after a first version auto-restarted Live): a
change while Playing/Paused **only stops** and drops the stale StreamPlayer — no automatic re-play;
the next manual Play connects with the new values. This also removed `videoProfile.ts`'s earlier
(v1.57) "restart a playing Live stream on profile pick" behavior — don't reintroduce either restart
without asking. (If it ever comes back: wait for the old session's `statechange` STOPPED before
play(), or the old StreamPlayer's `mediaRouter.terminate()` can hit the same `<video>`.) Not automated (TC-57 manual): the equivalence harness
has one fixture WS endpoint. While verifying, TC-10/TC-11 and TC-14 in `tests/window-ui-equivalence/`
were confirmed failing *without* this change too (pre-existing, not investigated here).

## FR-4.10's protocol lock never reached the player on https:// pages (2026-12-15)

Found on GitHub Pages: HTTPS radios, but SUNAPI went to `https://<host>:80/stw-cgi/attributes.cgi`.
`setupDevice()` applied the lock with `changehttptype()`/`onchangehttptype()`, which write through
`state.getSelectedPlayer()`. That is still `null` until `setupDiscovery()`'s `onPlayerSelect()`,
so both threw inside their own try/catch. `onPlayerSelect()` then copied the element's markup
default `port="80"` back into `#port`, and `player.https` stayed `false`. On an http:// page the
defaults already matched, which is why the nodejs server and the Playwright suite (both http://)
never showed it. The lock now writes `#port` and every player's `.port`/`.https` directly.
Anything else in a `setup*()` that writes via `getSelectedPlayer()` before `setupDiscovery()` has
the same trap.
Each write is skipped when the value already matches: the player fires `changeport` on every
`.port` assignment, even an unchanged one, and the resulting extra `onchangeport` debug line on
http:// pages failed equivalence TC-23 in CI on the first push of this fix.

## Control panel: connection card, device summary, tabs (2026-12-16)

Requested directly by the user ("implement all" of a proposed Control-panel review; window-ui SRS
FR-4.12). Non-obvious points:
- **SRS FR-13 is Modals** — the new requirement is FR-4.12 (Control panel). Check the FR number is free
  before using it; this repo has collided twice already (FR-12.8, FR-2.7).
- **Connect is the SUNAPI switch + one `play()`**, so FR-4.11/FR-15.5 rules keep applying. Status comes
  from `device.ts` hooks; a failed chain only unchecks the switch, so its reason stays visible.
- **The failure codes are XHR statuses from the player package's `SunapiClient`**: 401 (after its one
  Digest retry), 490 (account lock), 408 (its 5 s timeout), 0 (never completed: wrong host/port, or a
  certificate the browser rejected — indistinguishable, so one message carries both hints).
- **Tabs hide whole subgroups**; ids are unchanged. Tests needing a control on another tab click its
  tab first. Row action glyphs are CSS `::before` because TC-4 compares row `textContent` with legacy.
- **Recent devices never store credentials**; a chip goes through the row-selection function, so the
  FR-4.10 port lock (80/443 outside the extension) applies to it too.

## Escape anywhere toggles the player's fullscreen (2026-12-16)

`@melchi45/rtsp-over-websocket`'s `RTSPOverWebSocket` constructor adds a `keyup` listener to `document`
that calls `toggleFullScreen()` for keyCode 27 (Escape) and 122 (F11), with no check of the event
target or `defaultPrevented`. Any Escape used by this page's UI therefore also flips the video
fullscreen. Found while writing TC-86 (SRS FR-7.8.9, the collapsed calendar's popup): after Escape
closed the popup, clicks "hit" `.video-container`, which had grown to the whole viewport. Fix used:
the calendar panel stops the `keyup` of the Escape it handled (a `keydown` flag, then
`stopPropagation()` on the matching `keyup`) -- **removed on 2026-12-22 with rtsp-over-websocket 1.1.20,
which no longer handles Escape (REQ-PLY-149); new Escape-to-close UI needs nothing special now.** Before that, any new Escape-to-close UI here needed the same, and
existing ones (modals, the settings dashboard) still trigger the toggle; a real fix belongs in the
player package (ignore Escape whose keydown was default-prevented, or only act when the player has
focus).

**On both pages `.fullscreen` reads `false` while the player is fullscreen** (measured 2026-12-17):
`true` right after `#fullscreen` is clicked, `false` about 100 ms later while `document.fullscreenElement`
*is* the player, `true` again after exiting. The cause is the page, not the player package (an earlier
version of this entry blamed the package; reading its source corrected that): on every fullscreen change
the player's `exitHandler()` dispatches `changefullscreen`, and FR-11.1's `onchangefullscreen()` (in
`screen.ts`, same in the legacy page) listens to it and flips `.fullscreen` again -- the "double-toggle
risk" FR-11.1 preserves on purpose. On exit the flip sets it back to `true`, whose setter calls
`toggleFullScreen()` again (no user activation by then; in the probe the page stayed out of fullscreen). TC-22 read the
value the moment `fullscreenElement` was set and sometimes caught it before that flip (about 1 run in 5);
it now waits until the value reads the same twice 100 ms apart, then compares the two pages. Separately,
the package's own `.fullscreen` getter doesn't track the real state either (fullscreen entered via the
keyup handler or the context menu leaves it `false`). Either way, use `document.fullscreenElement` to
tell whether the video is fullscreen. Both package problems are filed upstream as
melchi45/rtsp-over-websocket#6.

## Connection card: label-above grid form (2026-12-16)

The user reported the connection inputs crowded to the left with too little spacing (window-ui SRS
FR-4.12.5). Non-obvious points:
- **`#device` and `#user` can't carry the layout themselves.** `session.ts`'s `onPlayerSelect()` sets
  their inline `display` to `block`/`none` (legacy behavior; TC-7 compares that `style` with the old
  page). So the v2.12 card's own `display: flex; gap: 8px` had never applied — one cause of the
  crowding. Spacing is now `margin-top` on `.connect-card > * + *`, and `#user`'s grid sits on an inner
  wrapper. Any future layout on those two elements needs the same treatment.
- **Breakpoints are a container query on the card**, not a media query: `#drag` resizes the panel.
- **An empty field on Connect is `attention`, not `failed`**: `checkUserAccount()` throws an AuthError
  before any request, so it gets an amber one-line "Enter the password to connect" and an
  `aria-invalid` input, instead of a red "Missing connection details" + the raw message.
- **`npm run build` and the extension's native host**: a running `wisenet-udp-host.js` (started by the
  browser) has its cwd in `dist/chrome-extension/native-host/`, so `rm -rf dist/chrome-extension` empties
  the folder and then fails on that directory, leaving the extension with no `manifest.json` until a full
  build succeeds. `node scripts/build.js node && node scripts/build.js shared-v2` is enough for the
  Playwright suite in the meantime.

## Capture modal: fit the image, in viewport units (2026-12-17)

Reported by the user with a screenshot: Capture during playback showed the image spilling out of the
modal, past its close button. `#capture` keeps the legacy `width="640" height="480"` attributes, the
shared `.modal-content-popup` is capped at 480 px, and nothing constrained the image to it (the legacy
page has the same markup and the same bug). Fixed in `css/control-panel.css`, scoped to `#myCapture`
(SRS FR-13.2, TC-89), not in `modal.css`, which `src/shared/` and `#myModal` share.
- **Why viewport units and not `max-width: 100%`**: the box is `width: fit-content`, so it sizes from
  the image's max-content width. A percentage limit is resolved only after that, so a tall image
  limited by `max-height` left the box at full width with empty bands beside it. `calc(92vw - 12px)` /
  `calc(88vh - 40px)` limit the image before the box measures it, so the box hugs it.
- **The close button needs its own row**: it is `float: right`; next to a block image it would sit on
  top of it. `display: block; text-align: right` puts it above the image instead.

## `changefullscreen` echo removed ahead of rtsp-over-websocket REQ-PLY-149 (2026-12-22)

The package fix for issue #6 (PR melchi45/rtsp-over-websocket#8) makes `.fullscreen` the real state
and its setter really enter/leave. This page answered `changefullscreen` with the same toggle as the
`#fullscreen` click (FR-11.1, from the legacy page); with the fixed package that echo exits fullscreen
right after entering it. The echo is gone (SRS v3.03); `changefullscreen` now only mirrors the state into
`#fullscreen`. Works on 1.1.19 too, so it can land before the package release. Checked in Edge Canary on
the real camera with both builds: fullscreen stays, the checkbox follows it, Escape on the calendar popup
does not enter fullscreen, and (new package) Stop then `element.play()` starts at the pick, where 1.1.19
resumed the stopped session (00:06:41 instead of 03:38:12).
- `node_modules/@melchi45/rtsp-over-websocket` on this machine is a **symlink to `../rtsp-over-websocket`**,
  so a full `npm run build` ships whatever that checkout last built, not the lockfile's 1.1.19. CI installs
  from the registry. Check the link before assuming which package build a local `dist/` contains.
- Once the package release is out: bump the dependency, then drop `videoControl.ts`'s `play()`
  `startTime` re-assignment (FR-6.9 v3.02 workaround for issue #7).

## UI translation: page-side tables, English pinned in tests (2026-12-24)

ROADMAP F9 phase 1 (`docs/i18n-component/`). The user first asked for a Language setting with Korean,
then, mid-change, for "the representative languages, at least 16 and at most 25": 20 left-to-right
languages ship. Decisions worth keeping:

- **Not `chrome.i18n`**: it exists only in the extension and can't be switched from the page; the same
  `src/shared-v2/` page ships as the Node.js example page and the GitHub Pages demo. Tables are plain
  TS objects bundled into `window.js`; `Record<MessageKey, string>` makes a missing key a build error.
- **English must stay byte-identical**: the equivalence suite compares English text with the legacy
  page. `en.ts` values were copied from the existing strings, and `initI18n()` rewrites the markup even
  in English so a markup/table mismatch shows up there first.
- **`playwright.config.ts` pins `locale: 'en-US'`**: the default setting is Auto, so on a non-English
  machine (this repo's own developer machine is Korean) every equivalence spec would otherwise compare
  a Korean page with the English legacy page.
- **`data-i18n` only on leaf elements**: `applyTranslations()` sets `textContent`. The automatic-
  discovery label held its checkbox, so its text moved into a `<span>`.
- **Status line kept as functions**: re-calling `setStatus()` on a language change would hide the
  certificate button and re-mark empty fields, so `connectionPanel.ts` stores text/hint closures and
  re-renders only the text.
- **No RTL yet**: Arabic/Hebrew need a mirrored split layout; left for phase 2.
- **18 of the 20 tables are machine-written** (by subagents, from `en.ts`, following `ko.ts`'s choices)
  and need native review; the unit test only checks keys, non-empty values and placeholders.

## HTTPS on a port other than 443 fell back to HTTP in the extension (2026-12-25)

`onchangeport()` had `player.https = (port === 443)` from the original page. Typing 8443 set it to false,
the player answered with `changeprotocol`, and the HTTPS switch flipped back. Selecting a discovered
device put the switch right afterwards but not `player.https`, so SUNAPI used HTTPS and the stream did
not. The player package does the same inside its `port` setter, without a `changeprotocol` event: after
assigning `.port`, always assign `.https` too. Found by TC-EXT-5 on its first CI run: the local player stub sent no `changeport` event, so it passed
without the real package.

## Play right after a channel change: frozen picture, Stop did nothing (FR-4.11, 2026-12-28)

Reported: Live on channel 1, change to channel 2, Play, and Stop does not work. A channel change re-runs the
SUNAPI chain (0.5-2 s on a real multi-channel camera). Play is enabled again as soon as the old session's
STOPPED arrives, usually earlier than that. The chain's non-null `player.sunapiClient = …` then stops
and discards the `StreamPlayer` that Play had just built. Depending on the timing, the new stream never
started, or it stopped after a moment. In between, `element.player` was null while the buttons still showed
Playing, and Stop threw 0x1000 "player object is not exist". Waiting 1.5 s before Play hid the bug.

Play now waits for the chain (`state.playAfterSunapiInit`). Any new code that starts a stream should go through
`videoControl.ts`'s `play()`, not `player.play()`, or it brings this back.

## `_locales` only for what the browser shows (2026-12-29)

ROADMAP F9. `src/chrome-extension/_locales/` has two texts: the description and the toolbar menu entry. The page keeps
its own tables. The context menu text is set once, in `onInstalled`, so it follows a changed browser language only
after the extension is reloaded or updated. Folder names use `_` (`pt_BR`), the page's files `-` (`pt-BR`).
