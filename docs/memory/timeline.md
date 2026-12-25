# Event timeline

Part of the project memory; the index is [`MEMORY.md`](../../MEMORY.md).

## vis-timeline restyle: `groupTemplate()`'s `font-size: 3px` was a bug, not minimalism

While giving the Playback recording timeline (`vis.Timeline`, not `vis.Network` — see
`docs/architecture.md`'s pointer to `timeline.css`) a modern restyle, found that
`updateTimeline()`'s `groupTemplate()` set the group label and its "Hide" button to `font-size:
3px` via inline styles (`label.style.fontSize = "3px"`). Inline styles beat any external
stylesheet rule regardless of specificity, so no amount of CSS restyling could have fixed this —
it had to be removed at the source. There's no comment or test tying this to intentional
behavior (unlike some of this file's other "looks like a bug but isn't" entries), and 3px is
below any plausible legible size, so this reads as a genuine leftover mistake rather than a
preserved quirk. Replaced with CSS classes (`.timeline-group-label`/`.timeline-group-hide-btn` in
`timeline.css`) so the group label/button are both actually readable and themeable.

## `updateTimeline()`'s "hardcoded to today" bug that wasn't — a misdiagnosis, then a self-inflicted one

A user reported (against a **real device**, not the mock server) that Search Timeline returned
valid data but `vis.Timeline` showed nothing. Two separate investigations happened, in order:

1. **Reading `src/shared/window.ts`'s source** showed `updateTimeline()`'s `vis.Timeline` options
   hardcode `start`/`end` to *today's* calendar day and never adjust them afterward — a plausible-
   looking explanation ("real recordings from any other day render outside the visible window").
   A `visTimeline.fit(...)`/`setWindow(...)` call was added to `src/shared-v2/playback.ts` to "fix"
   this, and passed against `tools/mock-sunapi-server/`'s (then only 3-item) fixture.
2. **The user then reported real performance numbers from testing** with genuinely large data.
   Investigating that surfaced the *actual* bug: the real device's `getTimeline()` response is
   wrapped as `{TimeLineSearchResults: [...]}`, but `src/shared-v2/playback.ts` was passing the
   whole wrapper (not `.TimeLineSearchResults`) into `updateTimeline()`, which silently did nothing
   (`undefined.length`, swallowed by the outer `.catch()`). The mock server's fixture had the exact
   same unwrapped shape, so this was invisible to equivalence testing on either side. **Fixing this
   one line was the entire real fix.**
3. Scaling the mock fixture to ~150 items (matching the real report's volume) to verify the
   envelope fix then revealed that step 1's `fit()` "fix" was itself broken — it rendered **zero**
   `.vis-item` elements at that volume, versus the original's (correct, unmodified) full render.
   `vis.Timeline` (this vendored 4.20 build) already auto-fits its window to real item data the
   first time `setItems()` runs with actual items — the hardcoded `start`/`end` options only ever
   mattered before any items existed. The "bug" in step 1 never actually existed at runtime;
   `fit()`/`setWindow()` was removed entirely, and rendering matched the original exactly once both
   the real bug (2) was fixed and the fake one (1) was un-fixed.

**Lesson**: a plausible bug found by reading source alone, without a live side-by-side comparison
against real (or realistically-sized) data, produced a fix for a problem that didn't exist — and
that fix then became a second, real, more severe regression once real data volume exposed it. Both
`docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior" and `SRS.md`'s FR-7.6 carry this as
a retracted entry rather than silently deleting it, specifically so this reasoning trail (why it
looked right, and what live testing had to reveal to unwind it) isn't lost. See
`docs/window-ui/TC.md`'s TC-18 for the equivalence test at realistic volume that this whole thing
turned into.

## "vis.Timeline is slow" turned out to be redundant network round trips, not rendering

A follow-up to the entry above: after the envelope-unwrap fix, the user reported vis.Timeline
still *felt* slow against a real device (`requestAnimationFrame`/reflow console violations). Rather
than guessing again, this was profiled directly:

- **Chrome DevTools Protocol `Profiler` via Playwright** (`newCDPSession(page)` +
  `Profiler.start()`/`.stop()`, sampled during the actual `#search_timeline` click) showed ~95% idle
  time and under 50ms of real JS/layout work for a 150-item render — identical on both
  `src/shared/` and `src/shared-v2/`. vis.Timeline itself was never the bottleneck.
- **Counting actual HTTP requests** (`page.on('request', ...)` against
  `tools/mock-sunapi-server/`) during the same flow showed `initSunapiManager()`'s
  ~6-7-round-trip chain (attributes → videosource → videoprofilepolicy → videoprofile → timezone →
  dateinfo) firing **multiple times** for one user flow — the original has no guard against this at
  any of its ~12 call sites (every one only checks the target field/session state, never "is a
  chain already running"). Near-free on localhost/mock; each redundant chain is a real, compounding
  cost against actual camera network latency.
- One specific, very findable-only-live trigger: clicking `#use_sunapi_client_checkbox` right after
  typing credentials moves focus away from `#password`, and the **browser's own native
  blur-triggered `change` event** fires there even though nothing was edited — the original's
  unconditional re-init on that event turns it into a second full chain, effectively every time a
  user turns SUNAPI on right after typing a password.

Fixed with two narrow, independent guards in `src/shared-v2/` (a `sunapiInitInFlight` re-entrancy
flag in `state.ts`, and a same-value check in `session.ts`'s username/password handlers) — not a
rewrite of the many call sites' own pattern. See `docs/window-ui/DESIGN.md`'s "Deviations from
legacy behavior" (4th entry) and `docs/window-ui/TC.md`'s TC-27, which counts real network requests
rather than just checking DOM state, specifically because DOM-state-only equivalence checks had
already missed this class of problem entirely.

**Lesson**: when a performance complaint doesn't match where you'd instinctively look (here: "the
chart library must be slow"), profile before fixing — CPU sampling ruled out the suspected
component in one pass, and request-counting pointed straight at the real one. Both are cheap to set
up via Playwright + CDP and are worth reaching for before further source-reading guesses, especially
after the previous entry's lesson about what pure source-reading missed.

## `vis.Timeline` item positioning bug — real, reproducible, confirmed pre-existing, root cause not found

The user reported, against a real device, at ~150-item volume: every `.vis-item` in `#timeline`
renders (correct count, correct classes, correct text content) but every single one collapses to
the *exact same* pixel position — no `left`/`top` inline style is set on any of them at all (`vis`
positions items via `position: absolute` + inline styles; without one, all default to the same
spot). This was found while implementing the user's requested `updateTimeline()` redesign (merge
Normal/Event into one auto-stacked "All" group, dynamic per-Type coloring — see the FR-7.6 v1.14
entries in `docs/window-ui/SRS.md`/`DESIGN.md`), initially suspected as a regression from that
change.

**Confirmed NOT a regression from that redesign** — this was the single most important finding,
worth the effort spent reaching it: temporarily restoring the exact original, untouched two-group/
subgroup `updateTimeline()` code (matching what shipped before this session touched the function at
all) reproduces the identical failure, in the identical real-app context, at the identical volume.
Whatever this is, it predates today's work entirely and was never actually verified with real (or
even mock, ~150-item) data by a human looking at the rendered result — `tests/window-ui-equivalence/`'s
own TC-18/TC-32 only assert `.vis-item` *count*, never actual position, so this has been silently
passing undetected the whole time FR-7.6/FR-7.8 existed.

**What was individually ruled out** (each tested in isolation against the real running app, not
guessed): `stack: true` vs `false`; `groups` present vs. entirely removed; `subgroup` fields present
vs. absent; `maxHeight` from `60px` to `300px`; `#timeline`'s own `min-height` (`0` vs. an explicit
`60px` — the container itself measures a perfectly normal, non-zero width and height at construction
time regardless); the `new vis.DataSet(options)` vs. `new vis.DataSet()` constructor-argument quirk
(a previously-documented "confirmed harmless" pattern — still confirmed harmless, not the cause);
calling `.redraw()` after `.setItems()`; forcing a synchronous reflow (`void container.offsetHeight`)
before constructing the `Timeline`; `container.scrollIntoView()` immediately before construction, at
both `block: 'nearest'` and `block: 'center'` (confirmed via direct `getBoundingClientRect()`
logging that the container really is fully within the viewport when this is done — still broken);
item volume (reproduces identically with only 5 items, not just 150 — ruling out any
performance/virtualization-at-scale theory); calling `updateTimeline()` twice per action (confirmed,
via a call counter + stack trace log, that it's called exactly once); headless vs. headed
(`--headless=false`) Chromium; and `document.fonts.ready` timing (custom webfont not yet loaded at
measurement time). None of these changed the outcome.

**What was NOT successfully isolated**: a from-scratch minimal reproduction — same vendored
`vis.js`/`vis.css`, same exact 150-item data shape/timing, built through the exact same Vite/Rollup
IIFE bundling this app uses (ruling out an ESM/CJS-interop bundling explanation directly) — renders
every item correctly positioned and spread across the full width. Progressively adding back pieces
of the real app's actual ancestor chain around `#timeline` (`#container`/`#right_panel` with
`position: absolute; right/top/bottom; width: 70%`, nested `.panel-stack`/`.panel`/`.panel-body`
with `display: flex; flex-direction: column`) still rendered correctly in isolation — meaning
whatever the real trigger is, it depends on some aspect of the live page's actual state/DOM/CSS this
reproduction attempt didn't capture (a real device screenshot from earlier in this same session,
before this specific redesign, appeared to show a working, well-populated timeline — though that was
never confirmed against this exact ~150-item/1-day-search combination, so it isn't proof the bug is
new; it may simply never have been looked at closely enough before).

**Status: unresolved, reported to the user as such rather than silently shipped as fixed.** The
FR-7.6 v1.14 redesign (single auto-stacked group, dynamic coloring) is unaffected by this bug either
way and was kept — it's a real, independently-justified change the user asked for, not a workaround
for this issue. Whoever picks this back up next should start from "confirmed pre-existing,
reproducible at 5 items, not caused by groups/stack/height/scroll/volume/redraw/reflow/font-timing/
headless-mode, not reproducible in an isolated same-library same-bundling same-approximate-CSS test"
rather than re-deriving any of that.

## `updateTimeline()`'s v1.14 auto-stacked "All" group still wasn't enough — replaced with `stack: false` + per-Rule# rows

Immediately after the v1.14 redesign above shipped (single `"All"` group, `stack: true` for
automatic overlap-only sub-rows), the user reported the timeline was **still** too tall, and asked
for two more things: (1) `"All"` should show Normal + every Rule# together on one literal line, with
per-rule-type coloring, and (2) when the result set contains more than one distinct Rule#, each
Rule# should get its own additional row.

The root realization: `stack: true`'s "only stack where items overlap" was exactly the source of the
remaining height problem — a busy channel's Normal/Event segments overlap in time constantly, so
`"All"` kept growing new sub-rows anyway, just fewer than the old fixed 2-row layout. The fix was
`stack: false` (a single itemSet-wide `vis.Timeline` option, not per-group — confirmed by reading
`node_modules/vis/dist/vis.js`'s `Group`/`ItemSet` source: every `Group` shares its parent
`ItemSet`'s `options` object directly, so there is no way to stack one group and not another), which
forces every row to a literal single line regardless of overlap. Per-Rule# rows are then just
additional `vis.DataSet` groups (sorted by trailing rule number, e.g. `"Rule2"` before `"Rule10"`),
populated by adding each non-`"Normal"` event a **second time** with a different `id` (DataSet ids
must be unique) under `group: <its own Type>` — `"All"` and the Rule-specific row both hold their own
copy of the same event, which is why selecting/clicking either behaves identically (same
`start`/`end`/`className`, `select`'s handler already read `className` not `group`, so it didn't need
to change). `assignEventColorClass()` also moved from "whichever type is seen first this render gets
color 0" to parsing the trailing digits out of the type string (`"Rule3"` → palette index 2), so a
given Rule keeps the same color across separate searches instead of shifting with event order.
Finally, `maxHeight: '60px'` (right-sized for the old single-row assumption) became `height: 'auto'`
+ `maxHeight: '300px'`, so total height now tracks however many rows (`"All"` + N distinct Rules)
this particular render actually needs.

One test consequence worth flagging for whoever touches this next:
`tests/window-ui-equivalence/video-playback-audio.spec.ts`'s TC-18 used to assert the new page's
total `.vis-item` count equals the old page's exactly — that's no longer true by design, since
Rule#-typed items now render twice (once in `"All"`, once in their own row). The test was rewritten
to compare the old page's total against just the new page's `"All"`-row count (`.vis-foreground >
.vis-group` — one direct-child div per `vis.Timeline` group, `"All"` always first since it's added
first), asserting that's an exact match, and separately that the new page's grand total is strictly
higher. See `docs/window-ui/SRS.md` FR-7.6 v1.15, `DESIGN.md` v1.16, and `TC.md` v1.11.

## `vis.Timeline` replaced entirely by a new custom widget — the still-open positioning bug's fate

Right after the v1.15 change above shipped, the user attached a screenshot of a different
application's dark "ONVIF Timeline" view — a collapsible "ALL EVENTS" mini-overview row (a density
strip with a highlighted zoom-viewport range and a playhead), per-event-type named rows below it
with colored bars/duration labels, and explicit zoom controls — and asked for that visual style.
Offered a choice (`AskUserQuestion`) between reskinning `vis.Timeline`'s colors or a full custom
rebuild, the user chose the full rebuild, and separately chose to exclude the reference's per-event
thumbnail images (no data source for them — SUNAPI's `getTimeline()` returns no per-event image).

The reskin option wasn't just less-preferred, it was actually impossible to fully satisfy: grepping
the vendored `node_modules/vis/dist/vis.js` for `minimap`/`overview` returns zero matches — `vis.
Timeline` has no overview/minimap sub-widget at all, so the requested "ALL EVENTS" viewport-highlight
strip can't be reached by any amount of CSS restyling. This was the deciding factor recommended back
to the user before they chose.

Built a new component, `src/component/event-timeline/` (its own MRD/PRD/SRS/DESIGN/TC set,
`docs/event-timeline-component/`), hand-rolled vanilla DOM/TS matching `calendar`/`switch`/
`disclosure`'s no-charting-library convention. The core design insight: the overview row and the
detail rows are drawn on **two different scales sharing one zoom-window state** — the overview row
always scales to the *full data extent* (never zooms) and draws a highlight rectangle mapping the
current zoom window onto that same full-extent scale; every detail row scales to the *current zoom
window* instead. Dragging the overview's highlight rectangle (body = pan, edges = resize/zoom) is
therefore the same mechanism as the "ALL EVENTS" viewport display, not a second bolted-on scrollbar
widget. `updateTimeline()` in `playback.ts` still computes the exact same `"All"` + per-Rule#
`rows`/`items` shape the v1.15 change above established (`assignEventColorClass()`'s Rule#-keyed
coloring unchanged) — only the rendering layer changed, from a `vis.DataSet`/groups pair to this
component's own `rows: EventTimelineRow[]`/`items: EventTimelineItem[]` options.

One directly relevant consequence for the still-open item-positioning bug documented above (every
`.vis-item` collapsing to the same pixel position in this app's real `#right_panel` layout, root
cause never found): **it no longer applies to `src/shared-v2/`**, simply because `vis.Timeline` is
no longer used for this feature here at all — there's no `vis.Timeline` instance left in this code
path for that bug to trigger against. This is not a fix in any general sense: the bug's root cause
was never found, and `src/shared/`'s own untouched original still uses `vis.Timeline` for its
equivalent feature and remains fully exposed to it, unaffected by this change. Anyone revisiting
that bug later should look at `src/shared/window.ts`, not `src/shared-v2/`.

Since a second `mountEventTimeline()` call for the same container does NOT reuse a previous
instance (unlike `calendar`'s `WeakMap`-cached idempotency) — `playback.ts` rebuilds this widget's
entire `rows`/`items` from scratch on every search anyway, so caching would need its own `setData()`
API for no real benefit — `updateTimeline()` now explicitly calls the previous `state.eventTimeline`'s
`destroy()` before mounting a new one, replacing the old code's implicit "just overwrite the
variable, the DOM was already wiped by `innerHTML = ''`" pattern with an explicit teardown (also
disconnects the new component's own `ResizeObserver`, which `innerHTML = ''` alone would have
leaked). See `docs/window-ui/SRS.md` FR-7.6 v1.16, `DESIGN.md` v1.17, `TC.md` v1.12, and
`docs/event-timeline-component/` for the new component's full spec.

## Timeline items displayed raw `"Rule3"` instead of the configured `RuleName`, and matched the wrong channel's same-numbered rule

Reported directly by the user with a real device's `eventrules.cgi?msubmenu=dynamicrules` response:
Timeline results (`recording.cgi?msubmenu=timeline`) label events by `Type: "Rule<N>"` (1-based),
but the UI showed that raw string verbatim instead of the rule's own configured `RuleName` (e.g.
`"MD 1"`) — the `Rule<N>` → `RuleName` lookup already existed (`playbackCalendar.ts`'s
`populateRuleSelect()`, for the Rule dropdown, see the entry below this one for its 1-based-offset
history) but was never wired into `updateTimeline()`'s own item/row labels at all.

Fixed by caching the last `getDynamicRules()` response on `state.dynamicRuleEntries` (populated by
`refreshEventRules()`, the same fetch the dropdown already used) and adding `resolveEventLabel()` in
`playback.ts`, which converts a `"Rule<N>"` `Type` to `Rule: N-1`'s `RuleName`, falling back to the
raw string if nothing matches. `"Normal"` items are left untouched — they aren't rule-triggered data
and were already correctly special-cased elsewhere (`assignEventColorClass()`).

The first cut matched candidates purely by `Rule` number, and the user immediately followed up: since
`getDynamicRules()` returns every rule configured on the *whole device*, not scoped to one channel,
and `Rule` numbering isn't guaranteed unique across channels, matching on `Rule` alone risks
resolving to a *different channel's* same-numbered rule on a multi-channel NVR. The fix ties back to
something already established the hard way in the entry below this one: `recording.cgi`'s own
`ChannelIDList` query param and `eventrules.cgi`'s `EventSources[].Channel` field are the *same*
0-based numbering space (`Number(player.channel) - 1`) — so `resolveEventLabel()` now additionally
requires the candidate rule's `EventSources` to include a row whose `Channel` equals the currently
selected player's own 0-based channel, the exact same value already sent as this search's own
`ChannelIDList`. See `docs/window-ui/SRS.md` FR-7.6 v1.17/v1.19.

Separately, unrelated to the Rule-matching fix but landed alongside it (same user, same session):
timeline item selection previously nulled `endTime` and disabled `#end_date`/`#end_time` specifically
for `"Normal"`-classed items — an undocumented `src/shared/window.ts` quirk with no rationale found
anywhere in the original, reproduced in `src/shared-v2/` up through v1.17 purely for parity.
`recording.cgi` always returns a real `EndTime` for every result row regardless of `Type`, so nothing
about the data justified singling out Normal. Reported as unwanted; `onSelect` no longer branches on
`className === 'normal'` — every item now sets and enables both Start and End Time. `src/shared/`'s
own untouched original keeps the old behavior. See `docs/window-ui/DESIGN.md`'s "Deviations from
legacy behavior" (FR-7.6 v1.18 entry).

## `#timeline` outlived Playback mode: moving it to a sibling position (for FR-7.8's two-panel split) fixed one hiding case but broke another

`#timeline`'s `<div>` was deliberately moved out from inside `#playback_control` to a sibling of both
`#playback_control`/`#playback_control_calendar` when FR-7.8 (the Calendar search panel) was added —
otherwise a `display:none` ancestor would hide it whenever the *other* Playback panel was the one
showing, defeating the goal of both panels rendering into the same shared timeline. That fix was
correct as far as it went, but it was also the only place `#timeline` visibility was ever wired to
anything: `updatePlaybackSunapiUIVisibility()` only ever set `style.display` on the two panels
themselves, and once `#timeline` was no longer nested inside either one, nothing in the codebase set
its `display` back to `'none'` under any condition. The result: switching Play Type from Playback to
Live correctly hid the Manual Start/End Time fields (they live inside `#playback_control`) but left a
previous Playback search's rendered timeline sitting on screen indefinitely, since a plain
`style.display = 'block'` (set by `updateTimeline()`/`runOverlappedAndTimelineSearch()` whenever a
search returns results) never gets touched again by anything outside the search flow itself.

Reported directly by the user, who noticed the exact asymmetry ("Date picker hides, timeline
doesn't"). Fixed with one added branch in `updatePlaybackSunapiUIVisibility()` (`playbackCalendar.ts`),
gated specifically on `!isPlayback` (Live mode) rather than the pre-existing `showCalendar`/`else`
branches, so the original sibling-placement behavior — never hiding `#timeline` when only switching
*between* the two Playback sub-panels — stays exactly as before. The lesson for next time a shared
element moves out from under a hide/show ancestor for one reason: check whether anything else was
implicitly relying on that ancestor to hide it too, not just the one case that motivated the move. See
`docs/window-ui/SRS.md` FR-7.8 v1.20 / `DESIGN.md` v1.20.

## A real device's Timeline response mixed in a different channel's Rule events -- `resolveEventLabel()`'s channel check wasn't enough on its own

Reported directly by the user with a screenshot of the live app: with Channel 1 selected/queried
(`ChannelIDList=0`), the rendered `#timeline` showed `Rule5`/`Rule6`/`Rule8`/`Rule9` rows alongside
CH1's own `MD 1 (CH1)`/`MD 2 (CH1)` rows — but those four Rules are configured on Channel 2, per
`eventrules.cgi`'s own `EventSources[].Channel`. The v1.19 fix a few entries above (channel-matching
in `resolveEventLabel()`) only affects the *label* shown for a Rule# row/item — it doesn't stop the
row/item from being built in the first place. Since `resolveEventLabel()` falls back to the raw
`Type` string when no channel-matching rule is found, a cross-channel Rule event still rendered, just
unresolved (`"Rule5"` instead of a real name) — exactly what the screenshot showed.

The real question this raised: is a channel's Timeline response from the device itself supposed to
be scoped by `ChannelIDList`, with these appearing due to a device-side quirk, or is this expected and
purely a client-side filtering gap? Either way, the client has no way to *request* a narrower
response than the device already returned, so the fix has to be client-side regardless: added
`eventAppliesToChannel()` (`playback.ts`), using the exact same `state.dynamicRuleEntries` cache/
0-based-offset lookup as `resolveEventLabel()`, and filtering `results[0].Results` down to
`channelResults` at the very top of `updateTimeline()`, before either the row-building or
item-building loop ever sees the array. Two deliberate "don't filter" cases, both erring toward
showing rather than hiding when uncertain: `"Normal"` (never rule-triggered, always belongs to
whichever channel was actually queried) and a `Rule<N>` with **no** entry in `state.dynamicRuleEntries`
at all — as opposed to an entry that exists but for a different channel. The former is a genuine
"can't tell" case (rules not cached yet, e.g., calendar panel not yet opened this session); filtering
it would only ever hide data incorrectly, never correctly, since there's nothing to compare against.
See `docs/window-ui/SRS.md` FR-7.6 v1.25.

## Draggable current-time marker (FR-14): a design error, corrected before it shipped

`src/shared/window.ts` shows `#seeking_date`/`#seeking_time` (Playback's current-position readout)
in the Video Control panel, driven by `ontimestamp()`'s `'playback'` case. The user asked for two
things on top of that: (1) show that same position as a moving line inside `#timeline`, and (2)
dragging that line should seek `rtsp-over-websocket`, updating `seeking_date`/`seeking_time` as it
does. Implemented first, incorrectly, as: move the `#seeking_date`/`#seeking_time` *display itself*
into the Event Timeline widget (a new "Current Time" readout inside `event-timeline.ts`), reasoning
by analogy from the FR-13 Selected Time consolidation earlier that same session (which *was*
explicitly requested — collapsing several scattered fields into one widget-owned control). That
analogy did not hold here and the user rejected it sharply: "누구 맘대로 Current time 을 timeline
에 넣으라고 했어... 내 의도를 모르면 물어봐라" (nobody told you to put Current Time in the
timeline — if you don't understand my intent, ask). The actual request was narrower: leave
`#seeking_date`/`#seeking_time` exactly where they already are; the timeline only gains a
non-duplicating visual marker plus drag-to-seek behavior on it.

Corrected design (see `docs/event-timeline-component/SRS.md` FR-14, v2.1): `setCustomTime()` now
also accepts `null` to hide the marker; `playback.ts`'s `ontimestamp()` only updates it while
`readyState === PLAYING`; `videoControl.ts`'s `onstatechange()` explicitly clears it
(`setCustomTime(null)`) on `STOPPED`/`PAUSED`, since `ontimestamp()` simply stops firing once
playback isn't `PLAYING` and nothing else would ever clear a stale line otherwise. Dragging the
marker (`onCustomTimeSeek`, fires once on pointer release, matching an earlier
"drag continuously vs. once on release" clarification from the same user) writes straight into the
existing `#seeking_date`/`#seeking_time` inputs and calls `player.seekingTime`, mirroring the
existing `onDoubleClick` handler's GMT-aware branching and `readyState === PLAYING` guard rather
than inventing a new seek pathway.

The general lesson, stated directly by the user: a consolidation pattern validated for one field
(Selected Time) does not automatically license applying the same move to a different field (Current
Time) just because they look structurally similar (both are "a time associated with the timeline").
When a UI-placement decision isn't explicitly covered by what was asked, ask before moving something
out of where it already lives — don't extend an approved pattern by analogy.

## FR-14 follow-up: two more real bugs found testing the corrected design, one pre-existing and unrelated

Testing the corrected FR-14 marker (above) surfaced two more real bugs, reported directly by the
user, neither of which was actually caused by FR-14 itself:

1. **`#seeking_date`/`#seeking_time` (and Forward/Backward/Speed/BestshotFilter) were invisible
   whenever the Calendar/SUNAPI flow was active** — pre-existing since FR-7.8, just never reported
   until someone went looking for Seeking Date/Time specifically. `updatePlaybackSunapiUIVisibility()`
   hides all of `#playback_control` (`display:none`) whenever `showCalendar` is true, but that
   container held more than manual-flow *search* UI — the "Control:" field-row (Forward/Backward/
   Speed/ISO checkbox/Seeking Date/Seeking Time) and BestshotFilter are video-playback controls with
   no relationship to which search flow found the recording. Fixed by extracting them into a new
   sibling, `#playback_video_controls`, gated on `isPlayback` alone — the same "shared, gated only on
   Playback mode itself" pattern `#timeline` already used (see FR-7.8's own DESIGN.md note), just not
   yet applied to this block when the Calendar split was first built.
2. **The marker didn't visually cover the "ALL EVENTS" overview row** — a real layout bug in the
   FR-14 work itself, not a regression: `renderCustomTime()` appended the marker into `.event-timeline-rows`
   (the detail-rows container), which is a *sibling* of the overview row's own element, not an
   ancestor of it — so `top:0;bottom:0` only ever spanned the detail rows, even though visually
   abutting the overview row above made it look like one continuous line. Fixed with a new
   `.event-timeline-rows-wrapper` containing both the overview row and `.event-timeline-rows`; the
   marker now positions/appends relative to that wrapper instead.

Neither bug was caught by Playwright (`event-timeline.spec.ts`'s TC-6/7/TC-8 failures at the time
were the unrelated pre-existing viewport/pointer-capture issues, not these) — both were found only
by the user manually exercising Playback against a real device. General note for this pattern
specifically: a `display:none` toggle on a *container* silently takes everything nested inside it
down with it, including elements that have nothing to do with why the container exists — worth
double-checking what's actually inside a panel before gating its visibility on a condition that only
applies to *part* of its contents.

## "Normal" gets its own Event Timeline detail row too — not a reversal of the earlier All-row merge

An earlier session merged what used to be separate Normal/Event rows into one combined `"All"` row
(see this file's much earlier `vis.Timeline` history), and Rule#-triggered events later each got an
*additional* dedicated detail row alongside `"All"` (v1.15) — but `"Normal"` was deliberately excluded
from that per-type row treatment (`ruleGroupIds` explicitly filtered `key !== 'normal'` in
`playback.ts`), so it only ever showed up merged into `"All"`, never as its own row. The user asked
for Normal to get the same per-type row every Rule# already has. This is additive, not a reversal of
the original All-row merge — `"All"` still exists and still shows everything combined; Normal just
also now gets a second copy of each of its own items in a dedicated `"Normal"` row, exactly the same
mechanism (`colorClass === 'normal' ? 'Normal' : Type` picks the second copy's `rowId`) already used
for Rule# groups, gated the same way (`hasNormal` mirrors "only add a row for a type that actually
occurs"). Worth remembering because the two changes look superficially contradictory read out of
context ("merge Normal into one row" vs. "give Normal its own row") — they're actually orthogonal:
the merge was about not having *separate Normal-only and Event-only* rows any more; the per-type rows
are a *supplement* to the merged "All" row, and Normal simply hadn't been given one yet.

## Empty preset results were silently discarded — `updateTimeline()`'s data extent was purely item-derived

Reported directly by the user, alongside two smaller Event Timeline asks (wheel-zoom on the overview
row's own track, which had none; and a devtools-only `__web-inspector-hide-shortcut__` class the user
saw in the Elements panel, which is a Chrome DevTools "H" hide-element artifact, not anything this
codebase ever adds — nothing to fix there). The substantial one: "1H should show the full hour even
with no data, same for 6H/1D/1W/1M/1Y." Two independent bugs compounded to defeat this:

1. `mountEventTimeline()`'s `dataStart`/`dataEnd` (the full extent used for the overview scale *and*
   the outer zoom-clamp bound) were always computed purely from `config.items`' own min/max — with
   zero items, or items narrower than the requested period, the displayed extent silently shrank to
   match, never the actual requested `[fromDate, toDate]`.
2. `updateTimeline()` (`playback.ts`) skipped mounting the widget *entirely* whenever
   `results[0].Results` came back empty — just a "Result is empty" popup and nothing else. A 1H
   preset with genuinely zero motion events in the last hour (an entirely normal outcome, not an
   error) hit this every time, so there was no widget at all to even apply a wider extent to.

Fixed both: `MountEventTimelineOptions` gained an optional `dataRange: {start, end}` that seeds the
extent instead of it being purely item-derived; `updateTimeline()` narrowed its "is this an error"
check to just the outer envelope (`results.length === 0`) and now always passes its own requested
range through as `dataRange` from both call sites (the manual flow's `fromDate`/`toDate`, the
Calendar flow's `strSearchStartTime`/`strSearchEndTime` parsed to `Date`s).

**Follow-up, found immediately by re-running the Playwright suite** (not by the user): the first cut
of the `dataRange` fix *unioned* it with the item extent, "defensively, in case an item ever falls
outside the requested range." This union broke TC-6/TC-7 (click an item) and TC-8 (click a Hide
button) hard — every item rendered but crammed into an unusably tiny, overlapping sliver, so real
mouse/Playwright clicks landed on the wrong item or nothing at all. Root cause:
`tools/mock-sunapi-server/`'s Timeline fixture is a **fixed historical date** (`2026-01-15`,
hardcoded), while the actual test run's "now" was 2026-09-01 — a real server would never return items
outside its query window, so unioning was supposed to be a no-op, but this mock always returns the
same static fixture regardless of the query's actual date range (already documented elsewhere in this
file). Unioning a "now"-anchored requested range with a fixture dated ~7.5 months earlier produced a
combined extent spanning that entire gap, compressing all 150 real items into a sliver at one edge.
Fixed two ways: (1) dropped the union entirely — `dataRange`, when provided, is now the extent,
unconditionally, matching how a real, well-behaved server actually works; (2) also fixed the mock
fixture itself (`buildMockTimelineResults()`) to anchor its ~150-item, ~10-11-hour cluster to
`Date.now() - 20h` (computed once at server startup) instead of the fixed calendar date, so it stays
within a realistic "last 24 hours" window for as long as the mock server process stays up. Confirmed
safe against `CALENDAR_SEARCH_RESULTS`'s own use of the old `MOCK_DATE`-keyed object first —
`parseRecordedDaysFromCalendarSearch()` (`playback.ts`) only ever reads the response's `Result`
bitmask values, never checks that the object's own date *key* matches the currently-displayed
calendar month, so changing the Timeline fixture's anchor doesn't affect that calendar test at all.
Also had to add a *third*, unrelated fix to keep the same test suite green: `applyDiscoveredDeviceSelection()`'s
new FR-4.10 port lock (see the entry above) forces `#port` to `80`/`443` outside the extension on
every device selection — which broke every test that selects the mock device (whose "camera" is
really just the mock server itself, reachable only on its own non-standard port) and then relies on
live SUNAPI communication afterward. Fixed by having the test's own helper explicitly refill `#port`
back to the mock server's real port right after selecting the row (mirroring how it already
re-fills `#username`/`#password`), rather than weakening the FR-4.10 lock itself for a test-only
convenience it was never meant to accommodate.

The general shape of the ORIGINAL bug is worth remembering: a "full extent" that's silently *derived*
from the data (rather than the *request* that produced the data) looks correct for every
well-populated test case and is wrong in exactly the case nobody tests by hand — a short,
genuinely-empty window. Deriving the extent from data was fine back when every search was guaranteed
non-trivial (the original 3-month/1-day manual ranges); it stopped being fine the moment 1-hour
presets made "legitimately zero events" a routine outcome rather than an edge case. Separately, the
union follow-up is its own lesson: a "defensive" fallback added for a case that "should never happen
against a real server" can still be the thing that breaks against a *test double* that doesn't behave
like a real server at all — worth checking what the test fixtures actually simulate before assuming
defensive code is free.

## `eventAppliesToChannel()`'s cross-channel filter could itself wrongly drop same-channel events

Reported directly by the user, comparing a real device's raw `recording.cgi?msubmenu=timeline`
response against the rendered `#timeline` — the response was dense/continuous, but the rendered
result had visible gaps. Traced to `playback.ts`'s `eventAppliesToChannel()` (added earlier, see the
"real device's Timeline response mixed in a different channel's Rule events" entry above): for a
`Rule<N>` type, it did `state.dynamicRuleEntries.find(candidate => candidate.Rule === ruleNumber - 1)`
— finds the *first* entry with that Rule number, then checks only *that one* entry's
`EventSources[].Channel`. `getDynamicRules()` can list the same numeric Rule configured separately per
channel (the earlier cross-channel-leak bug only makes sense if it does), so when a different
channel's same-numbered entry happened to sort first in the array, `.find()` landed on it instead of
the actually-queried channel's own entry — wrongly rejecting a legitimate same-channel event as
"belongs to a different channel." `resolveEventLabel()` right above it never had this bug: its own
`.find()` predicate already required Rule number **and** `EventSources[].Channel` together in one
compound condition. Fixed `eventAppliesToChannel()` to match: `.filter()` down to every entry sharing
the Rule number first, then check whether *any* of them include the queried channel, instead of
picking one entry via Rule number alone and trusting it. General lesson: two functions solving the
"same Rule number, ambiguous across channels" problem right next to each other, only one of which
actually disambiguates correctly, is exactly the kind of inconsistency that's invisible reading either
function in isolation — worth checking that near-duplicate lookup logic in the same file actually
agrees before trusting a "this one's already been fixed" comment to also cover its neighbor.

## Event Timeline's Normal row had a different height than every other row — a bare `.normal` CSS class collision, not a component bug

Reported directly by the user, alongside two related layout complaints (row-title labels not lining
up across rows, and the overview row's collapse button not actually collapsing it — see below and
`docs/event-timeline-component/SRS.md` v2.9 for all three). This one took a real browser + DOM
inspection to find, not just reading the component's own source (`event-timeline.ts`/`.css`
individually looked correct in isolation): `src/shared-v2/`'s `window.html` loads `css/table.css`
reused as-is from `src/shared/` (same shared-asset convention as `socket.ts`), and that file has its
own, unrelated `.normal { height: 40px; border: 1px solid red; }` rule — meant for something else
entirely in the discovery result table. `playback.ts`'s `assignEventColorClass()` returns the bare
string `'normal'` as the Normal row's `colorClass`, which event-timeline.ts then adds as a literal,
un-namespaced CSS class on that row's label (`event-timeline-row-label normal`) and its items
(`event-timeline-item normal`) — a plain, single-class selector match, so table.css's rule applied
right alongside event-timeline.css's own (more specific, two-class) `.event-timeline-row-label.normal
{ color: ... }`, inflating just that one row's header height (measured live: 50px vs. 36px for every
other detail row) and painting a red border nobody asked for. None of the *other* color classes
(`motiondetection`, `ai`, `unknown`, ...) happened to collide with anything else on the page, which is
exactly why this stayed invisible until "Normal" specifically was added as its own detail row.
Fixed by namespacing every one of `EVENT_COLOR_CLASSES`/`assignEventColorClass()`'s color-class
strings with an `evt-` prefix (`evt-normal`, `evt-motiondetection`, ...) — matching the
`--evt-<class>-border`/`-bg` custom-property naming already used for the same classes — and updating
`event-timeline.css`'s selectors and the equivalence-test suite's own `.normal`-keyed locators to
match. General lesson: a component's own CSS/TS can be internally 100% consistent and still break
from a class-name collision with a completely unrelated, page-wide stylesheet it happens to share —
worth namespacing dynamically-assigned class tokens defensively rather than assuming a short, generic
name like `normal`/`ai`/`unknown` is safe just because nothing *inside* the component itself uses it
for anything else.

**Follow-up, requested directly by the user right after the `evt-` fix landed**: `table.css`'s
`.normal` rule had its `height: 40px` line deleted outright (its `border` line is untouched — only
the height was ever implicated), rather than leaving it in place now-unreachable behind the rename.
Same change also standardized every row to a fixed `height: 20px` (`.event-timeline-row`/
`.event-timeline-row-track`/`.event-timeline-overview-track`, previously auto/30px/25px
respectively) — see `docs/event-timeline-component/SRS.md` v2.10.

**Follow-up, requested directly by the user right after the `evt-` fix landed**: `table.css`'s
`.normal` rule had its `height: 40px` line deleted outright (its `border` line is untouched — only
the height was ever implicated), rather than leaving it in place now-unreachable behind the rename.
Same change also standardized every row to a fixed `height: 20px` (`.event-timeline-row`/
`.event-timeline-row-track`/`.event-timeline-overview-track`, previously auto/30px/25px
respectively) — see `docs/event-timeline-component/SRS.md` v2.10.

## Event Timeline row titles didn't line up, and the overview row's collapse button didn't actually collapse it

Two more parts of the same user report as the `.normal` collision above. Both root causes were
visible only by inspecting real rendered geometry (`getBoundingClientRect()`), not by reading the
CSS/TS in isolation:

- **Row-title alignment**: only the overview ("ALL EVENTS") row's header has a leading collapse
  button (`▾`); every detail row's header goes straight from its left edge to the label. That extra
  button (plus its `gap`) pushes the overview row's own label ~20px further right than every detail
  row's label starts, so the label column doesn't line up as the eye scans down the row headers.
  Fixed by giving every detail row header an invisible, same-width spacer
  (`.event-timeline-collapse-btn-spacer`) in the same position the real button occupies on the
  overview row — not by removing the button or restructuring the layout.
- **Collapse button**: `.event-timeline-overview-collapsed .event-timeline-overview-items { display:
  none; }` only ever hid the item markers, leaving the track itself (and the draggable
  zoom-window highlight inside it) at its original full height — clicking `▾` visibly changed
  nothing about the row's own size, just emptied it out, which reads as broken rather than as
  "collapsed." This was in fact the *documented, deliberate* v2.3-era design (SRS.md FR-3: "the
  highlight rectangle itself stays visible either way, since it's the pan/zoom control, not just a
  display") — reversed here per the user's direct, current request: the selector now targets
  `.event-timeline-overview-track` (items, highlight, and edge-handles together), so collapsing
  genuinely folds the row down to just its header, at the cost of the highlight/pan-zoom control
  also being unavailable while collapsed. Worth remembering next time this area changes again: this
  is the second time this exact behavior has flipped (v2.3 deliberately chose "keep the highlight
  visible", v2.9 deliberately reversed it) — check history before assuming either direction is
  obviously correct.

## Overlapped Id moved into the Event Timeline widget — remounting on Rule change nearly clobbered a manual pick

Requested directly by the user: move Overlapped Id (previously two separate, near-identical
`<select>`s DOM-built by `playback.ts`'s manual flow into `#overlapped_id_area` and
`playbackCalendar.ts`'s Calendar flow into `#calendar_overlapped_id_area`) into the shared Event
Timeline widget's own toolbar, immediately left of the 1H/6H/1D/1W/1M/1Y preset buttons — the same
single-canonical-control move `docs/event-timeline-component/SRS.md` v2.0 already made for Selected
Time. See that doc's FR-15 (v2.11) and `docs/window-ui/SRS.md` v2.14/DESIGN.md v1.28.

The one real design trap: `event-timeline.ts`'s `mountEventTimeline()` is **not** idempotent (FR-12)
— every `updateTimeline()` call fully destroys and rebuilds the widget, Overlapped Id select
included. `playbackCalendar.ts`'s Rule dropdown (`#event_rules_type`'s `change` listener,
`runCalendarTimelineSearch()`) redraws `#timeline` on every Rule change but deliberately does **not**
re-fetch Overlapped Id (`getOverlappedIdList()` doesn't depend on `Type`) — so a naive port would
have silently reset a user's manually-picked Overlapped Id back to the list's own default every time
they changed the Rule filter, since the freshly-remounted select has no memory of what was selected
before the destroy. Fixed by having `runCalendarTimelineSearch()` compute the query's own
`overlappedId` from `state.eventTimeline?.getOverlappedId()` (the *live*, pre-remount selection)
whenever it's still a member of the cached `currentOverlappedIds` list (true for a same-day Rule
change), falling back to that list's own default only when it isn't (a genuinely fresh day/preset
fetch just replaced the list) — and threading that same resolved value back into `updateTimeline()`'s
new `selectedOverlappedId` parameter (`event-timeline.ts`'s `setOverlappedIds(ids, selectedId)`) so
the remounted select keeps showing it instead of silently snapping to the default. General lesson:
whenever a stateful control moves into this component, check every caller that redraws `#timeline`
*without* also re-fetching that control's own data — FR-12's full-remount-every-time design means
"the control's value" and "the data used for the just-completed query" can silently diverge unless
the caller deliberately threads the query's actual value back through the next mount.

## Event Timeline current-time marker drifting from the playback readout it should match

`playback.ts`'s `ontimestamp()` (FR-7.7) computes two things on every `'playback'`-mode `timestamp`
event: the `#timestamp_date`/`#timestamp_time` readout (via `updateTimestampReadout()`) and the
Event Timeline's current-time marker (`state.eventTimeline.setCustomTime()`, FR-14). These used to
be computed by two *separate* code paths from the same `timestamp.detail.local`/`.timestamp`
payload — the readout via a plain `new Date(...).toISOString()` split into date/time strings, the
marker via a parallel `moment`-based calculation that branched on `#use_gmt`/device type
(`timestamp.detail.timezone`-derived UTC offset for the GMT case, `.utc()` otherwise). Reported
directly by the user with a screenshot: the marker sat far to the right of the actual playback
position, while the readout right next to it in the Video Control panel correctly showed the real
time. The practical fix, and what the user asked for directly, was to stop computing the marker's
Date separately at all: `updateTimestampReadout()` now moves the marker itself, reconstructing the
same instant its own `dateStr`/`timeStr` already represent. A new `moveTimelineMarker` parameter
(default `true`) preserves the existing "only move while actually PLAYING, else clear" guard the
`'playback'` case needs (a late in-flight timestamp must not re-draw a stale marker right as
`onstatechange()` clears it on PAUSED/STOPPED, per FR-14's own comment) — the caller passes
`elementPlayer.readyState === PLAYING` through instead of branching on it separately after the call.

**First attempt at this reconstruction was itself wrong, caught live by the user asking a follow-up
question.** `dateStr`/`timeStr` are produced by splitting a `'Z'`-suffixed `toISOString()` string
(`timestamp.detail.local`/`.timestamp`, both always ISO+`'Z'` regardless of any GMT setting), so
reappending `'Z'` when reconstructing (`new Date(dateStr + 'T' + timeStr + 'Z')`) looked like the
obvious round-trip. But the Event Timeline's own *items* (`updateTimeline()`'s
`new Date(timeline_element.StartTime)`) parse SUNAPI's actual wire format — a bare, timezone-less
`"YYYY-MM-DD HH:mm:ss"` string, no `'Z'` at all — which JS parses as **local** time, not UTC (see
`tools/mock-sunapi-server/server.js`'s `formatLocalSunapiTime()` comment, itself written after an
earlier live bug where the mock fixture's own `StartTime`/`EndTime` got this backwards). Appending
`'Z'` to the marker's reconstruction interpreted it as UTC instead, silently shifting the marker's
epoch by this machine's own UTC offset relative to how the surrounding items are positioned — the
exact same class of error already fixed once for the fixture itself, just relocated to the marker
side of the same timeline. The user then explicitly directed that this decision be tied to
`#universaltime_checkbox` (`player.coordinatedUniversalTime`) instead of being unconditional either
way: checked means this device's own timestamps are being treated as true UTC (append `'Z'`),
unchecked means local-styled digits (no `'Z'`, matching `formatLocalSunapiTime()`'s own convention).
Note that this checkbox's only other effect anywhere in the codebase is unrelated — it gates the
vendored `@melchi45/rtsp-over-websocket` player's own outgoing NVR backup/rangeClock request
formatting (`buildTimelineUri()`-adjacent code), nothing about the `'timestamp'` event's own
`local`/`timestamp` fields or how SUNAPI's Timeline response is parsed — but the user's own domain
knowledge of the intended semantics ("Coordinate UTC Time") took precedence over that code-only
reading, and this is the second follow-up question in this same fix that corrected an assumption a
pure read of the existing code led to (see the `'Z'`-appending mistake above) — a sign this specific
area is easy to get subtly wrong from code alone and worth double-checking against the user's own
understanding of the device/checkbox semantics before changing again. `updateTimestampReadout()`
also now `console.log`s the resolved marker Date on every move (prefixed `[FR-14]`), per the user's
own request, so the actual value can be checked live in the browser console against
`#universaltime_checkbox`'s state. **Removed later the same day**, once that log had done its job
diagnosing the camera seek bug below (it fires on every timestamp update — many times a second
during playback — and was pure noise once the real fix landed) — see the next entry and
`docs/window-ui/SRS.md` FR-7.7 v2.20.

## Double-clicking an Event Timeline item during playback seeked to the wrong time, and Selected Time never updated

Reported directly by the user with a console trace: double-clicking a 4-minute event
(`17:11:51`-`17:15:55`) while playback was already running seeked to `17:18:39` -- outside the
event's own range entirely -- and `#selected_start_date`/etc. (and `player.startTime`/`endTime`)
stayed on the previous, unrelated range instead of reflecting the double-clicked event.

Two independent bugs combined to produce this:

- `src/component/event-timeline/event-timeline.ts`'s `handleItemOrTrackActivation()` computed the
  double-click's `time` from `rowsContainer.getBoundingClientRect()` without subtracting
  `ROW_HEADER_WIDTH_PX` (150px, each row's label column) first -- every other pixel/ratio
  conversion in the file does. Since `rowsContainer`'s own bounding rect spans the label column
  *and* the track, this shifted every computed `time` later within the current zoom window by
  roughly (header-width / total-width) of its span -- large enough, at real window widths, to land
  well past a double-clicked item's own end.
- `src/shared-v2/modules/playback.ts`'s `onSelect` (which sets `startTime`/`endTime`/Selected Time
  from a clicked item) bails out entirely while `readyState === PLAYING` -- correct for a plain
  click (Selected Time is a pre-play config panel), but `onDoubleClick` had nothing to compensate:
  it only ever computed a `seekingTime` from the (buggy) pixel `time`, with no path back to the
  actually-clicked item at all.

Fixed on both sides:

- `mountEventTimeline()`'s `onDoubleClick` callback gained a second, optional argument -- the
  matched `EventTimelineItem` when the double-click landed on one -- alongside a corrected `time`
  computation (subtracts `ROW_HEADER_WIDTH_PX` like everywhere else does).
- `playback.ts` extracted `onSelect`'s body into `applyItemToSelectedTime(item)`; `onDoubleClick`
  now calls it too whenever the widget hands back an `item`, and seeks using that item's own
  `start` instead of the pixel-derived `time`. A double-click on empty track space (no item under
  the cursor) is unaffected -- still seeks using `time` as before, now just computed correctly.

See `docs/event-timeline-component/SRS.md` FR-8 v2.14/DESIGN.md v2.10 and `docs/window-ui/SRS.md`
FR-7.6 v2.24/DESIGN.md v1.41.

## Event Timeline's per-row Hide button removed; the overview row's collapse button retargeted a third time

Requested directly by the user, two changes to `src/component/event-timeline/event-timeline.ts`:

- The per-row "Hide"/"Show" toggle button (every row, overview and detail alike, `setRowHidden()`/
  `hiddenRowIds`) is removed outright -- no replacement, no `EventTimelineController` API added in
  its place. `.event-timeline-hide-btn`/`.event-timeline-row-hidden` are gone from
  `event-timeline.css` too.
- The overview ("ALL EVENTS") row's own `.event-timeline-collapse-btn` no longer collapses that
  row's own track at all -- it now collapses/expands `.event-timeline-rows` (the detail-rows
  container), hiding every per-Rule row at once while "ALL EVENTS" itself stays visible either way.
  The `.event-timeline-overview-collapsed` class/CSS is gone; `.event-timeline-rows-collapsed`
  (applied to `.event-timeline-rows` itself, not the overview row) replaces it.

Worth remembering: this is the **third** time this exact button's behavior has changed direction
(see the entry above, "Event Timeline row titles didn't line up..." -- v2.3 kept the overview
track's highlight visible while collapsed, v2.9 made the whole track fold instead). This time the
button doesn't touch its own row's track at all any more -- it was reinterpreted as "collapse
*everything below* ALL EVENTS," not "collapse ALL EVENTS itself." Check `docs/event-timeline-
component/SRS.md`'s history table (currently v2.15) before assuming any of the earlier behaviors
still apply.

See `docs/event-timeline-component/SRS.md` FR-3/FR-10 v2.15, DESIGN.md v2.11, TC.md v1.12, and
PRD.md v2.1.

## Event Timeline's channel filter, added to fix a reported "cross-channel leak," turned out to be hiding real data -- reverted after a second look at real device data

Direct same-day follow-up. The earlier fix at `docs/window-ui/SRS.md` FR-7.6 v1.19/v1.25/v2.12
(`resolveEventLabel()`/`eventAppliesToChannel()` in `playback.ts`, `populateRuleSelect()`'s own
channel filter in `playbackCalendar.ts`) was built on a specific real-device report: querying
Channel 1's Timeline returned `Results[]` rows for `Rule5`/`Rule6`/`Rule8`/`Rule9`, Rules configured
(per `eventrules.cgi?msubmenu=dynamicrules`) on Channel 2. That was read as the device leaking a
different channel's events into the wrong query, so both the Rule dropdown and the rendered
timeline were filtered down to only the currently-selected channel's own Rules.

The user came back with the full `eventrules.cgi?msubmenu=dynamicrules` response for the device in
question (9 Rules: `Rule 0-3` on CH1 — EFD 1/2, MD 1/2 — `Rule 4-8` on CH2 — TD 1/2, Diff 1, MD 1/2)
and a live screenshot, and confirmed directly: those CH2-configured Rules showing up while CH1 was
queried are not a leak to filter out — they're real events that belong on CH1's own rendered
timeline. The device in question is a dual-sensor (optical + thermal) camera where both logical
channels share one physical recording/timeline; a Rule's *configured* channel (which lens/sensor
triggers it) is unrelated to which channel's Timeline query surfaces its results.

Reverted across three places: `resolveEventLabel()` now matches a `"Rule<N>"` Type to its
`RuleName` by Rule number alone, no channel check; `eventAppliesToChannel()` (the
`Results[]`-filtering helper) is deleted outright, so `updateTimeline()` renders every result the
device returns; and `populateRuleSelect()`'s Rule dropdown lists every configured Rule regardless
of channel, not just the selected one. `refreshRuleSelectForChannelChange()` still re-fetches on
channel change (kept for parity with `resetPlaybackSearchStateForChannelChange()`'s existing reset
ordering), even though the resulting list no longer actually differs by channel.

The lesson: a plausible-looking "cross-channel leak" diagnosis, even one that matched a real,
reproducible symptom, was wrong about *which* side was buggy — the device's actual behavior (shared
timeline across sensor channels) was correct, and the client-side filter added to "fix" it was the
real bug. Confirming against the device's own configuration data (the full Rule list, not just the
one symptom) before filtering is what caught it.

See `docs/window-ui/SRS.md` FR-7.6/FR-7.8.2 v2.35 and `docs/window-ui/DESIGN.md` v1.52, and
`docs/event-timeline-component/`'s own point-marker fix earlier the same day for the unrelated CSS
bug found while investigating this same screenshot.

## Event Timeline point (diamond) markers drew 5px right of their real time — vertical centering existed, horizontal did not

Reported directly by the user, from a real device's Timeline response and a screenshot: zero-
duration events (`StartTime === EndTime`, e.g. instantaneous Rule triggers) render as a small
rotated-square "diamond" marker (`event-timeline.ts`'s `buildItemEl()`, `isPoint` branch) rather
than a bar, and at a high zoom level (the reported case was ~x32) their positions visibly didn't
line up with the underlying data.

Root cause: `buildItemEl()` sets the point marker's `left` to the item's exact time (`timeToRatio(
item.start, ...) * widthPx`), same as a bar item's left edge. But unlike a bar, a point marker is a
fixed 10px×10px box meant to be *centered* on that time, not left-aligned to it.
`.event-timeline-item-point` (event-timeline.css) already did this correctly on the vertical axis
(`top: 50%; margin-top: -5px;`) but had no horizontal counterpart — no `margin-left: -5px;` — so
`left` landed on the box's left edge, and the marker's actual visual center (what a user reads as
"the event's time") sat 5px to the *right* of the real time. Bar items were unaffected — their
`left`/`width` are both computed from real start/end edges, not a fixed centered box. The pattern
this was missing already existed elsewhere in the same file for the same reason:
`.event-timeline-custom-time-hit` (the current-time marker's drag hit-target) uses `margin-left:
-3.5px` specifically so its own `left` targets the exact playhead position despite being wider than
1px.

Fixed by adding the missing `margin-left: -5px;` to `.event-timeline-item-point`.

See `docs/event-timeline-component/SRS.md` FR-3 v2.16, `DESIGN.md` v2.12, and `TC.md` TC-21.

## Playback step 3: timeline setData() and the search cache (2026-12-16)

SRS FR-7.6 v2.96 / FR-7.8.8, event-timeline FR-18, DESIGN v2.19:

- **The event-timeline component's FR-12 said a `setData()` had "no real benefit".** In use, every Rule
  change and day/preset search rebuilt the whole widget and dropped the zoom and collapsed rows. The
  component now has `setData()`; `mountEventTimeline()` itself still always builds a new instance.
  **Trap when editing the component:** `buildRows()` runs during mount, before the playhead/selection
  `let`s further down are initialized (TDZ) — it must not reference them; `clearRows()` (only called
  after mount) may.
- **`updateTimeline()` may only update in place the instance it mounted with the same callbacks**
  (`timelineMount`): callbacks are captured at mount, and the manual and Calendar flows pass different
  `onRangePresetSelect`s; the Calendar shell has none.
- **The search cache only covers fixed ranges.** Preset ranges are "now"-relative, so their keys never
  repeat. Cached reply objects are shared: anything reading them must copy, not mutate (the two
  current consumers do). TC-82c had to move from a repeated day click to the 1D preset because a
  repeated day click is now a cache hit with no request at all.

## Playback layout step 3: the timeline under the video (2026-12-17)

`#timeline` now lives in `#stage`'s `#playback_dock` (window-ui SRS FR-2.9), not the Video tab. Things
that weren't obvious:

- **The default row split makes `#stage` narrow.** `state.rowSplitRatio` defaults to 30, so at
  1280×720 the timeline gets ~370 px instead of the ~840 px it had in the control panel. That exposed
  two event-timeline bugs that the wide control panel had hidden (FR-20): the axis always drew 5
  intervals (labels overlapped), and the compact ≤ 768 px layout was a *viewport* media query, which
  never fires on a wide screen however narrow the widget is. Both now follow the widget's own width.
  The toolbar still wraps to four lines at that width. Since FR-2.10 Playback widens the column to at
  least 50% (a Playback drag is kept under its own key, `wisenet-row-split-ratio-playback`), so Live's
  narrow default stays untouched.
- **`logDock.ts` has to know about it.** The log dock's automatic height and clamp are computed from
  `#stage`'s height minus the video; without subtracting `#playback_dock` the two docks overflowed
  `#stage` and the video was squeezed. Its `ResizeObserver` also observes the dock: a `hidden` element
  reports 0×0, so toggling `hidden` fires it.
- **Margin on `#timeline`, not on the dock**, because `#timeline` stays `display:none` until the first
  search and a dock margin would leave an empty strip under the video.

## Timeline clicks did nothing in Playback: four causes (2026-12-22)

Reported by the user ("Normal item click never changes Selected Time") and reproduced on a real
camera (192.168.44.40) by driving a separate Edge Canary profile with the unpacked extension through
Playwright (`launchPersistentContext`, channel `msedge-canary`, `--load-extension`; the camera's
self-signed TLS still needs the native-host bypass checkbox, `--ignore-certificate-errors` alone was
not enough for the extension's requests). The mock server could not show it: its Timeline items are
anchored to "now", outside the Calendar day the tests click, so tests now route their own items.
- **Live kept running under Playback.** Connect starts Live; the Live/Playback switch only changed
  `playType`. `onSelect` returned early while `PLAYING`, so every click was dropped. The switch now
  stops Live first (`runAfterStop`), and a single click applies while playing (SRS v3.02).
- **`itemsById` was never refreshed by `setData()`** (event-timeline FR-18, PR #22): after an
  in-place update a click resolved ids against the first search's items. Easy to miss because ids
  are just `Result` numbers, which repeat across searches.
- **Overlapping 2 px bars:** the last-drawn bar won the click. Now picked by time (FR-21).
- **The player resumes from frames that arrive after `stop()`.** `onRTSPOverWebSocketTimestamp()`
  sets `_localTimestamp` with no state check, so a late frame refills it after `stop()` cleared it,
  and `generateRTSPURL()` prefers it to `startTime`: picked 03:36, played from 01:48. Page-side
  workaround in `play()` (re-assign `startTime` when a newer pick exists); the package itself is
  unchanged.

## Timeline redesign "D", step 1: one-row toolbar (2026-12-22)

The user picked proposal "D" (A's one-row toolbar + day minimap, C's event list) from a design canvas
and approved a three-step plan with the recommended options: keep the app's event colors (not the
Hanwha Vision DS data colors the mockups used), list only the zoom window's events, collapse the list
on narrow hosts, keep the 1H–1Y presets, one PR per step. Step 2 adds lane sub-labels (event type from
`dynamicrulesoptions`, matched to `dynamicrules`' `EventSources`) and a tooltip -- check that mapping
against a real device's two responses first, an earlier design built on it was reverted. Step 3 adds
the event list and previous/next event.
- Step 1 (event-timeline FR-22) is CSS only. The toolbar DOM was already one flex row: it wrapped to
  three rows at the real ~780 px column because its content was wider, not because of the markup.
- Captions are hidden off-screen below 900 px with the clip pattern, not `display: none`, so screen
  readers keep them; TC-85 still reads their text.

## Timeline redesign step 2: sublabels, hover card, and a playhead drawn in the wrong place (2026-12-22)

- **Event type source.** A configured rule's `dynamicrules` entry already carries the localized type
  per source (`EventSources[].EventName_<Language>`, in the real-device shape the mock copies), so
  `dynamicrulesoptions` (`Type_<Language>`) is only the fallback, then the raw `Type`. Not checked
  against a live camera in this step (no credentials in that session).
- **The playhead was offset on narrow hosts since FR-20 (v2.23).** `event-timeline.ts` assumed a
  150 px label column (`ROW_HEADER_WIDTH_PX`) for the playhead, its drag and the double-click time,
  but CSS narrows the column at ≤ 768 px -- which, once FR-20 made that a container query, is the
  usual width under the video. Now measured from the axis spacer (`rowHeaderWidthPx()`).
- **Fixing it broke TC-92a**, which is the useful part: the playhead now sat exactly on the first
  item's start (where a fresh mount puts it), and its 9 px drag hit area swallowed clicks on that
  item. An unmoved press on the hit area is now forwarded as a click to what lies under it. Any
  future pointer-events element over the rows needs the same check.
- Items lost their `title` (it doubled the hover card); tests read `aria-label` instead.

## Timeline redesign step 3: event list and previous/next event (2026-12-22)

- **Opt-in, page marks what is listed.** The component only lists when mounted with `eventList: true`
  and leaves out rows marked `listed: false`; `playback.ts` marks Normal, since recording segments are
  not events and would crowd the list. Event-timeline FR-24, window-ui FR-7.9.10.
- **Where the buttons go.** Prev/next and the "Events" toggle sit under the row labels (axis row
  spacer), not in the toolbar: TC-93 pins the toolbar to one row at the usual width.
- **List height without a layout loop.** `contain: size` (with a 120 px floor) lets the list take the
  rows' height and scroll, instead of a long list growing the widget.
- **Overview-row picks have the bare id.** Items are duplicated into the detail rows as
  `<id>__group`; the list matches both, or a bar picked in ALL EVENTS would not mark its entry.
- **Scroll the entry, not the page.** The selected entry is kept visible by setting the list's
  `scrollTop`; `scrollIntoView()` would also scroll the page.
- Not checked against a live camera (no credentials in that session).

## Timeline hover card cut off under the last row (2026-12-22)

Checking a real camera (TNM-C2712TDR, one Rule12 row) showed the FR-23 card running past the widget's
bottom, where `#playback_dock` (`overflow: auto`) clips it. The card now flips above the item when it
would cross the widget's bottom (event-timeline FR-23.5, TC-99). The same check showed the Rule<N> =
`Rule` + 1 mapping and `EventName_<Language>` (only present when `Language=` is sent) hold on that
device: Timeline `Rule12` is `dynamicrules` `Rule: 11`, "움직임 감지", CH1.

## Timeline redesign step 4A: the approved layout, applied for real (2026-12-23)

After steps 1-3 the user compared the extension with proposal D and found the design "not applied":
the steps had added D's pieces (one-row toolbar, sublabels, list) inside the old structure. Step 4
is split in two PRs. Part A (event-timeline FR-25) is the structure: the overview row moved out of
`rowsWrapper` into its own root-level block above the list and the lanes, with ticks and a label
column as wide as the list; 300 px list with clock-only times (`formatClock`) and the window range;
36 px lanes with colour dots and gridlines; playhead label above the lanes. Part B is the toolbar.
The user kept the app's own colours instead of D's orange accent. Non-obvious: whether the list
shows depends on the 900 px container query AND the toggle, so the overview's label column width
and the body's minimum height are set from JS (`renderOverviewSide()`); a CSS-only
`.event-timeline-has-list` rule applied the minimum height while the list was collapsed and broke
the hover-card flip (TC-99).

## Timeline redesign step 4B: the design toolbar and the end-time popover (2026-12-23)

Part B (event-timeline FR-26) puts the toolbar on one row as in proposal D. The end time (Has End
Time + end date/time) moved into a popover from the "Selected time" chip, as recommended to and
approved by the user: D has no end-time fields, but playback still needs them. The chip's end button
shows "→ HH:mm:ss" while an end is set, since an item click always sets one (FR-7.6) and the user
would otherwise not see it. Prev/next and the list toggle moved from under the row labels into the
toolbar. Fitting one row at ~780 px needed the zoom readout off-screen below 900 px (clipped, not
`display: none`, so TC-85 still reads its text) and tighter presets; between ~900 and ~960 px the
toolbar may wrap to two rows.

## Timeline: matched to the approved design on a real camera, not on the mock (2026-12-23)

PRs #37/#38/#40 implemented proposal D's structure, and every check passed, yet the user found the page
still visibly different -- three times. What had been verified was element presence and layout, at
mock widths (1600/2400), never the real widget (~850 px on a 1736 px window at 125 %) side by side
with the design's own values. The ProposalD source in the design artifact carries exact values (track
heights, colours, tick spacing); FR-27 applies them and was checked by screenshotting the real camera
in Edge Canary after each change until nothing differed but intentional extras (☰ list toggle, the
"+ End"/"→ end" chip, the overview collapse caret, and the 1H...1Y search presets, which search the
last N ending now -- the design's 10M/30M/1H/1D are zoom widths, a different function).

Things that only showed up on the real device:
- At ~850 px the list was collapsed (900 px breakpoint), so the design's main feature was hidden.
- Ticks split the window evenly (`05:59:59`, `12-23 04:47:59`); the design uses round times.
- Rule colours came from the Rule number (Rule12 -> pink); the design colours by event kind.
- Overlapping translucent bars (Normal at 55 % opacity) stack darker; use an opaque color-mix.
- "Rule12" as a lane name is the camera's own `RuleName` (the default), not a lookup failure.

Test fallout worth knowing: the mock's ~150-item timeline is anchored to "now - 20 h", not to the
calendar day the tests click; it only looked in-range because the pre-#40 UTC parse shifted the day
extent by 9 h. TC-6/TC-7 used to click the first overview item (now a 2 px tick) and now runs a 1D
search first. With the playhead parked on a selected event, its 9 px hit area covers that bar; a plain
click passes through to the item underneath (FR-23), so selection still works.

## Event-list double-click: the entry is rebuilt between the two clicks (2026-12-24)

event-timeline FR-28 / window-ui FR-7.6 v3.16 (requested by the user): double-clicking an event-list entry plays
that event. The first click selects the entry, and selecting rebuilds every entry (`renderEventList()`'s key includes
the selection), so the second click hits a new `<button>`. The `dblclick` listener is therefore delegated to
`listScrollEl` (lives for the whole mount) and resolves the item through `listEntryItems`. Don't move it onto the
entries. TC-109 was checked to fail without the change.
