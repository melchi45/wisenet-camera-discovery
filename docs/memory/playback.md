# Playback: search, calendar, time, speed, frame steps

Part of the project memory; the index is [`MEMORY.md`](../../MEMORY.md).

## The `#broadcast`/`#usegmttime` cascading-failure bug

After the jQuery removal above, a user report ("selecting a discovered camera doesn't populate
the control panel; Play/Use SUNAPI/Light Mode don't work either") turned out to have one root
cause: `window.html` never had an element with `id="broadcast"` or `id="usegmttime"` (both
pre-existing, dating to the original migration commit — verified via `git log -p`). jQuery's
`$("#missing-id").click(fn)` is a silent no-op on an empty selection; the vanilla
`document.getElementById("broadcast").addEventListener(...)` throws `TypeError: Cannot read
properties of null` instead.

That throw happened at the very top of the first `DOMContentLoaded` handler — a synchronous
exception there aborted the *entire* handler, so none of the code after it ever ran: the
`<option>` never got appended to the dynamically-created player-list `<select>`, none of the
`rtsp-over-websocket` forEach loop's listener registrations happened (Play/Use SUNAPI/Light Mode
buttons), and `selected_player_id` stayed `null` forever, making `getSelectedPlayer()` always
return `null`. The discovery-table row-click handler then threw on its own first
`getSelectedPlayer().isplay` access, before ever reaching the code that fills in the hostname/
port fields.

**Fix**: wrapped both call sites in `document.getElementById(id) !== null` guards, restoring the
original silent-no-op behavior rather than deciding whether a Broadcast button or a
`usegmttime` field should actually exist (that's a separate, pre-existing product question, not
something this fix should relitigate).

**How this was actually diagnosed** (no real browser available in the sandbox that found it):
diffed every `getElementById("...")` argument in `window.ts` against every `id="..."` in
`window.html` to find genuinely-missing IDs, then ran the compiled `window.js` inside `jsdom`
(with `chrome`/`socket`/`moment`/`vis` stubbed) to get a real stack trace pointing at the exact
line. This diff-and-execute approach is worth repeating for any future "everything broke at
once" report in a jQuery-to-vanilla migration — jQuery's safety net makes missing elements
invisible until removed.

## `#usegmttime` cascading-failure bug, second occurrence: `updateTimeline()`

A second, previously-unfound instance of the same failure class as this file's
`#broadcast`/`#usegmttime` entry above: `updateTimeline()` (drives the recording timeline view)
called `document.querySelector('select[id="usegmttime"]').value` five times, unguarded, inside
its `if(!document.getElementById("use_gmt").checked)` branch. `#usegmttime` has never had a
corresponding element in `window.html` — same dead reference `on_player_select()` already guards
elsewhere — so this threw `TypeError: Cannot read properties of null (reading 'value')` on every
call where "Use timezone" was left unchecked (the common/default case).

**Why this one was harder to spot than the original**: the throw happens *after*
`visTimeline.setItems(items)` (so the timeline still renders and looks fine) but *before*
`visTimeline.on("click"/"select", ...)` are reached — so the visible symptom was "timeline draws
correctly, but clicking an entry does nothing at all," not an obvious crash. The exception then
propagated up through `updateTimeline()`'s caller (`search_oneday_timeline()`'s `.then()`
callback) and surfaced as a *rejected* promise, logged by the existing `.catch()` as `"getTimeline
error: {}"` — an empty object, because `fastJsonStringfy()` (a thin `JSON.stringify()` wrapper) is
useless on real `Error`/`DOMException` instances: V8 defines `.message`/`.name`/`.stack` as
non-enumerable, so `JSON.stringify(realError)` reliably yields `"{}"` regardless of what the error
actually is. That made an unrelated-looking "SUNAPI request failed" message the only visible trace
of what was actually a plain null-reference bug several layers away. Added `errorDetails()` (uses
`JSON.stringify(error, Object.getOwnPropertyNames(error))`) alongside `fastJsonStringfy()` for
future catch blocks that need to show what an Error-like value actually contains.

**Lesson for this codebase specifically**: a `document.getElementById("usegmttime") !== null`-style
guard at one call site does not mean every call site referencing that same dead id is safe — worth
grepping for `usegmttime` (and `broadcast`) repo-wide after any future window.ts change, not just
trusting that the original audit caught every occurrence.

## Three small copy-paste/wiring bugs in the playback controls, found in one pass

Not one bug with a deep root cause like the entries above — three unrelated, shallow ones that
happened to surface together while chasing a "Playback video doesn't play" report, worth
recording together since they're the kind of thing a quick `grep` for the pattern elsewhere would
have caught sooner:

- **`onchangeendtime()` read `#start_time`, not `#end_time`.** `getSelectedPlayer().endTime =
  endDate + 'T' + document.getElementById("start_time").value + "Z"` — applying/changing the
  Manual End Time field actually set the player's `endTime` using the *start* time's value,
  collapsing the playback range toward zero length. A straight copy-paste from the sibling
  `onchangestarttime()` that was never updated. This was the actual root cause of the reported
  playback failure.
- **`#audio_shift` had zero event listeners.** The input existed in `window.html` and
  `rtsp-over-websocket`'s element supports an `audioshift` setter for A/V sync, but nothing in
  `window.ts` ever read the field or assigned it — a UI control that looked functional but did
  nothing. Added `setaudioshift()` wired to the input's `change` event.
- **`set_use_universal_time()` chained through `.GMT` unnecessarily**:
  `getSelectedPlayer().GMT.coordinatedUniversalTime = ...`. `.GMT` returns a plain string (e.g.
  `"9"`), and assigning a property onto a string primitive throws in strict mode —
  `TypeError: Cannot create property 'coordinatedUniversalTime' on string '9'`.
  `coordinatedUniversalTime` was never nested under `.GMT` to begin with; it's `RTSPOverWebSocket`'s
  own independent setter. Fixed by dropping the `.GMT.` link entirely.

**Lesson**: `grep` for a handler's own name across the file after fixing one instance of a
copy-paste bug — `onchangestarttime`/`onchangeendtime` are exactly the kind of near-duplicate
pair where a fix to one raises the odds the sibling has the same mistake, and `#audio_shift`
being wired to nothing at all wouldn't have thrown or logged anything — it just silently never
worked, which is why it went unnoticed until someone asked "does the UI account for X" rather
than hitting a visible error.

## `SearchByUTCTime` capability and the capabilities-response object-vs-string trap

SUNAPI's Timeline Search only honors a `Z`-suffixed (UTC) date on devices whose
`/stw-cgi/attributes.cgi` capabilities response declares `SearchByUTCTime=true` (confirmed by
fetching the actual SUNAPI Application Programmer's Guide §8.6 — an internal-only host,
`http://55.101.56.209:8080/...`, reachable via plain `curl` but *not* through the WebFetch tool,
which force-upgrades `http://` to `https://` and that host doesn't speak TLS at all — worth
remembering if a future doc-lookup against an internal SUNAPI host gets a spurious
`WRONG_VERSION_NUMBER` from WebFetch: try `curl` directly before concluding the host is
unreachable). `window.ts` had a `#use_gmt` "Use timezone" checkbox that appends that `Z`
throughout every search/timeline call, with **no check at all** against this capability — see
`docs/architecture.md`'s "Playback controls" section for the fix
(`applySearchByUTCTimeCapability()`).

The more general finding underneath that fix, worth remembering on its own: **this codebase has
no XML capabilities parser** (a previous ~2500-line one was deliberately removed — see the
comment trail at `window.ts`'s `deviceInformation.attributes.IsAndroid` call site inside
`initPromise.then(attributes => ...)`), so `attributes` is a parsed object on JSON-firmware
devices but a raw XML *string* on others, and every existing `deviceInformation.attributes.X`
read (`MaxChannel`, `IsAndroid`) already silently degrades to `undefined` on the latter. Adding
`SearchByUTCTime` the same naive way would have had the identical silent-failure problem, so
`getCapabilityValue(attributes, name)` handles both shapes (direct property access on an object,
a targeted regex extraction on a string) instead — deliberately not a general parser, just enough
to read one named attribute out of either representation.

## Playback's Calendar search (`src/shared-v2/`-source-only) — why it's additive, not a replacement

Requested directly by the user: Playback + SUNAPI On gets a Calendar-driven search flow (pick a
day with recordings, rest fetches automatically) instead of the existing manual date-range flow
(`#playback_control`: type a date range, click Search Overlapped Id, click Search Timeline). Two
decisions worth recording, both confirmed via `AskUserQuestion` rather than assumed:

- **The old flow stays completely intact, reachable whenever SUNAPI is Off** (even in Playback
  mode) — this was explicitly *not* "the calendar replaces the old flow everywhere," because the
  calendar's own `calendarsearch`/`eventrules.cgi` calls need a live SUNAPI session to mean
  anything; without one there's nothing for it to show. `#playback_control` and the new
  `#playback_control_calendar` are separate markup with separate element ids on purpose (see
  `docs/window-ui/DESIGN.md`'s FR-7.8 section) — nothing about the old panel's ids or behavior
  changed to make room for this.
- **The Rule dropdown merges two different SUNAPI endpoints** (`getDynamicRulesOptions()` — what a
  channel *can* report — and `getDynamicRules()` — what's actually *configured*) because neither
  alone is enough: an unconfigured-but-supported event type is invisible from `getDynamicRules()`
  alone, and `getDynamicRulesOptions()` alone only has the less-friendly `Type_<Language>` label,
  not a configured rule's own `RuleName`/`EventName_<Language>`. The two sample JSON responses the
  user supplied don't even agree on which field holds the localized name
  (`Type_English` vs `EventName_Korean`) — the merge logic tries both, falling back to the raw
  `Type` value, rather than assuming one naming convention.

This whole feature has no `SunapiManager.ts` (`rtsp-over-websocket`) changes at all — every call it
needs (`getDeviceInfo`, `getDynamicRulesOptions`/`getDynamicRules`, `getCalendarSearch`,
`getOverlappedIdList`, `getTimeline`) already existed before this feature was scoped, confirmed by
reading `SunapiManager.ts` directly rather than assuming a new method would be needed.

**Real, only-found-by-running-the-suite conflict**: `tests/window-ui-equivalence/`'s pre-existing
FR-7.1-FR-7.7 tests (TC-15/16/18/27) had always turned SUNAPI on *before* exercising
`#playback_control`'s manual buttons — the natural order, and exactly the state this new feature
now shows the Calendar panel in *instead*. Four tests broke. The fix was on the test side (drive
`#search_overlapped_id`'s/`#hostname`'s own self-init guard instead of the checkbox, still
exercising the identical `initSunapiManager()` chain) rather than reconsidering FR-7.8's own
design — replacing the manual flow in that exact state is what was actually requested, so
`#playback_control` being genuinely unreachable there (not just hidden alongside a still-usable
alternate path) is correct, not a bug. Same lesson as this file's other "found live, not by
reading source" entries: a spec change's downstream effect on an *existing, passing* test suite is
easy to miss until the suite actually runs.

## Playback Calendar's Rule dropdown: `getDynamicRules()`+channel filter, 1-based `Rule<N>`, not a `getDynamicRulesOptions()` merge

The Rule dropdown design in this file's "Playback's Calendar search" entry above (merge
`getDynamicRulesOptions()` + `getDynamicRules()` by distinct `EventSources[].Type`, e.g.
`"MotionDetection"`, use the raw `Type` as the value sent to `getTimeline()`) was never actually verified against a real device's
Timeline endpoint — only against the mock server, whose fixture never validated what `Type` values
the real endpoint accepts. The user reported directly, with the real request/response: a real
device's `recording.cgi?msubmenu=timeline` only accepts `Type=Rule<N>` — a rule identifier derived
from `eventrules.cgi?msubmenu=dynamicrules`'s `Rules` array, never an `EventSources[].Type` string.
`MotionDetection` etc. are never valid values there at all.

**The fix** (`src/shared-v2/modules/playbackCalendar.ts`): drop `getDynamicRulesOptions()` from
this flow entirely. `getDynamicRules(language)`'s own `Rules` array already has everything needed
per entry — `Rule` (→ dropdown value, prefixed `"Rule"`), `RuleName` (→ dropdown label, the
user-configured display name like `"움직임 감지 (CH1)"`), and `EventSources[].Channel` (→ filter: only
show rules whose `EventSources` include the currently-selected channel). This surfaced a second,
related gap: the Rule list is now inherently channel-scoped, but nothing previously refreshed it on
channel change — `device.ts`'s `changechannel()` now also calls
`refreshRuleSelectForChannelChange()` (no-op if the calendar panel isn't visible, to avoid a wasted
request in Live mode).

**A third, immediate follow-up correction**: the user reported, right after the above landed, that
the `Rule<N>` numbering the Timeline endpoint expects is **1-based**, one higher than
`getDynamicRules()`'s own 0-based `Rule` field — `Rule: 0` is `Type=Rule1`, not `Type=Rule0`. The
dropdown's value is `'Rule' + (entry.Rule + 1)`. Two off-by-similar-but-distinct real-device facts
surfaced back to back here (which endpoint/field to use at all, then its exact numbering base) —
neither guessable from the sample JSON alone, both only surfaced by the user actually running a
query against a real device.

**A fourth follow-up, also from the user**: `#event_rules_type` had no way to search *every* event
type at once — only one specific Rule at a time. `getTimeline()`'s own `type` parameter already
defaults to `"All"` when omitted (`SunapiManager.ts`'s `buildTimelineUri()`), so `"All"` (value
`"All"`) is now always the dropdown's first, default option, ahead of the channel-filtered Rule
entries — matching the exact query the user specified
(`recording.cgi?msubmenu=timeline&...&Type=All`).

**Lesson, consistent with this file's other "found only against a real device" entries**: the mock
server's fixture matched the *shape* of a real response (the user's own sample JSON) but nothing
validated the *query semantics* on the other end (what the Timeline endpoint's `Type` param
actually accepts, its numbering base, or that an "any type" option needed to exist at all) until a
real device was hit. A structurally-correct-looking design built from sample response JSON alone
can still encode a wrong assumption about how a *different* endpoint consumes that data — and can
miss adjacent requirements (like an explicit "search everything" option) that only become obvious
once someone is actually trying to use the feature.

## Intermittent real-device 401s (getCalendarSearch, then getTimeline): a shared-state race in the vendored `rtsp-over-websocket` library, not this app

The user reported, against a real device: `getCalendarSearch()` (Playback Calendar's month search,
SRS.md FR-7.8.4) came back `401 Unauthorized` while every other concurrent/nearby request succeeded —
and, when asked, confirmed it "doesn't always happen" (their own words: "항상 발생하는 것은 아닙니다").
That detail was the key clue: a deterministic bug would fail every time; an intermittent one meant a
timing-dependent race, not a wrong request.

**Root cause, found by reading `@melchi45/rtsp-over-websocket`'s `SunapiClient` source directly (not
guessed)**: `authCount`, meant to cap HTTP Digest retries *per logical request* (an unauthenticated
probe → `401` with a challenge → one retry with credentials, give up if that also fails), is actually
unscoped **instance** state on `SunapiClient`, shared across every call made through that client —
and there is no request queue/lock anywhere in `SunapiClient` or `SunapiManager` to prevent two calls
from being in flight at once. `playbackCalendar.ts`'s `initPlaybackCalendarPanel()` fires
`getDeviceInfo()` (via `fetchLanguageAndRules()`) and, essentially simultaneously — `mountCalendar()`
fires its first `onMonthChange` synchronously as part of mounting — `getCalendarSearch()` (via
`runMonthSearch()`). If this is the first time in a while either needs a *fresh* digest challenge
(no cached `authInfo` yet), both fire unauthenticated probes and both get `401` back; whichever is
processed first increments the shared counter and correctly retries with credentials, but whichever
is processed second sees the counter already at its cap and fails outright — its authenticated retry
is never sent. Which one loses is timing-dependent (an interleaving of two independent request
lifecycles), matching exactly "doesn't always happen."

**The fix, and why it's a call-site mitigation rather than a library fix**: `SunapiClient` is a real
bug — this exact race could in principle hit any two concurrent SUNAPI calls anywhere in this app,
not just this one call site — but it lives in `@melchi45/rtsp-over-websocket`, a separately
versioned, privately-published GitHub Packages dependency; fixing it there wouldn't take effect here
without a version bump and republish, out of scope for what was actually asked. Instead,
`playbackCalendar.ts` gained a `firstShowBarrier`: the very first `getCalendarSearch()` each time the
panel is (re-)shown now waits for `getDeviceInfo()`'s own request to settle before firing, guaranteeing
one request warms the shared digest-auth cache before its sibling fires. This only delays that one
first call — the calendar grid itself still renders synchronously. **Not reproducible in Playwright**:
`tools/mock-sunapi-server/` returns `200` directly, with no digest challenge/response modeled at all
(see `docs/window-ui/TC.md`'s "Not verifiable in this environment" list) — this fix is verified by
code review and against the real device only.

**A second occurrence, same root cause, that corrected the above's "safe once cached" assumption**:
the user then reported the identical symptom again, this time against `getTimeline()` specifically,
triggered by a day click — well after the panel's initial show, i.e. NOT the one cold-start window
`firstShowBarrier` guards. Two details the user gave along the way ruled out other explanations
before landing on the same root cause: pasting the exact failing URL directly into the browser's
address bar returned a normal `200` (rules out bad credentials, a malformed URL, or a camera-side
problem — the request is valid in isolation), and the browser itself had no errors (rules out a
CORS/mixed-content/certificate issue). Both point squarely back at *this app's own concurrent
request pattern*, not the request's content. `runOverlappedAndTimelineSearch()`
(`playbackCalendar.ts`, FR-7.8.5) fires `getOverlappedIdList()` and `getTimeline()` concurrently on
**every single day click**, not just once — so the original "once a challenge is cached, concurrent
calls are safe" belief above doesn't hold in practice; a fresh camera-side challenge/nonce
apparently isn't durable across arbitrary later requests the way that reasoning assumed (plausibly
nonce rotation or single-use enforcement server-side — not confirmed from source, since that logic
lives on the camera, not in the vendored library). **The fix**: sequence `getTimeline()` to fire only
after `getOverlappedIdList()`'s own request settles, on every call now, not just the first — the same
technique as `firstShowBarrier`, applied per-click instead of once-per-show. Side effect, not a
concern: `getTimeline()`'s `overlappedId` argument now reflects the just-fetched list from *this*
click rather than a stale value from a previous one.

**Standing takeaway**: this is a real bug in `@melchi45/rtsp-over-websocket`'s `SunapiClient` (see
that repo's own `MEMORY.md` — the shared, unscoped `authCount` retry counter), documented there as
not yet fixed. Any *other* place in this codebase that fires two-or-more independent SUNAPI calls
concurrently is a candidate for the same intermittent failure — FR-7.1/FR-7.3's own
`getOverlappedIdList()`/`getTimeline()` pattern in `playback.ts` fires them concurrently too and has
not been reported as failing, but that doesn't mean it's actually safe, only that it hasn't been hit
yet. If it comes up again, sequencing (as done twice here) is the known, tested mitigation; a real
fix requires a version bump + republish of the vendored library, which has been deferred twice now
in favor of the immediate, real-device-blocking fix.

**A third occurrence, predicted by the takeaway above, this time predating both of the fixes
already in place**: the user reported the identical symptom (real device, `attributes.cgi` AND
`system.cgi?msubmenu=deviceinfo` both `401`) one step earlier in the flow than either prior
instance — `initSunapiManager()`'s own `attributes.cgi` probe (`SunapiManager.init()`) racing
`fetchDeviceLanguage()`'s `getDeviceInfo()` (`system.cgi`). Root cause: SRS.md v2.16 moved
`fetchDeviceLanguage()` to fire "as soon as SUNAPI turns On" — `device.ts`'s
`on_change_use_sunapi_client()` calls `initSunapiManager()` then `fetchDeviceLanguage()`
back-to-back, synchronously — without accounting for `initSunapiManager()` itself needing a fresh
digest challenge for `attributes.cgi` at that exact moment (turning SUNAPI on is, by definition,
always a "cold" digest-cache moment for that device). Same fix pattern as before: `fetchDeviceLanguage()`
now fires from inside `initSunapiManager()`'s own `attributes.cgi` success handler (`device.ts`)
instead of from `on_change_use_sunapi_client()` directly, so it's sequenced *after* the request that
was already guaranteed to need a fresh challenge, rather than racing it. See docs/window-ui/DESIGN.md
v1.43/SRS.md v2.26. This confirms the takeaway's warning generalizes beyond the two call sites
already fixed — worth checking any future new SUNAPI call site fired at/near SUNAPI turning On,
not just ones added inside the Calendar panel.

## Playback Calendar's own grid was laid out horizontally — a stray `class="field"`, not a component bug

The user reported (with a screenshot): the month/weekday header and the day-number grid inside
`#playback_calendar` were rendering side-by-side in one row instead of stacked vertically. The
component itself (`src/component/calendar/calendar.ts`) was correct — its `render()` appends three
separate block-level children (`.calendar-header`, `.calendar-weekday-row`, `.calendar-grid`) that
should simply stack. The actual cause: `src/shared-v2/window.html`'s `<div class="field"
id="playback_calendar">` — `.field` (`window.css`) is `display: inline-flex; align-items: center`,
meant for label+input pairs elsewhere on the page, accidentally copy-pasted onto this container too.
That turned the calendar's three stacked sections into flex items laid out in a row, vertically
centered — which is also why the header/weekday content visually landed next to the *middle* row of
the day grid rather than above it (its small height, centered against the much taller multi-row
grid, put it near the grid's vertical midpoint). Fix: removed `class="field"` from that one div;
`calendar.css`'s own layout was never the problem, and no code in `calendar.ts` needed to change.

## Calendar's highlighted-recorded-days data had no channel-change refresh, unlike the Rule dropdown right next to it

`getCalendarSearch(YYYY-MM, channel)` (FR-7.8.4) — the request behind the Calendar's highlighted
"this day has recordings" days — is channel-scoped the exact same way `getDynamicRules()`'s Rule
dropdown is (FR-7.8.2, see the entry above about that dropdown's 1-based `Rule<N>` offset). The Rule
dropdown already had a channel-change refresh, `refreshRuleSelectForChannelChange()`, called from
`device.ts`'s `changechannel()` — but nothing equivalent existed for the Calendar's own month search.
Switching `#channel` while the Playback (SUNAPI) Calendar panel was showing correctly re-fetched the
Rule list, but the Calendar kept showing whichever channel's recordings it had last fetched, until the
user happened to navigate to a different month (which re-fetches for the new month anyway, incidentally
also picking up the new channel).

Reported directly by the user, who also proactively stated the precondition mid-request: every one of
these Playback (SUNAPI) Calendar requests — Language, Rule dropdown, Calendar month search, day-click
Overlapped Id/Timeline — must only ever fire while Play Type is Playback. That's exactly what the
existing `panel.style.display !== 'none'` guard in `refreshRuleSelectForChannelChange()` already
enforces (`#playback_control_calendar` is only ever shown when Play Type is Playback *and* SUNAPI is
On — see FR-7.8's `updatePlaybackSunapiUIVisibility()`), so the new `refreshCalendarSearchForChannelChange()`
(`playbackCalendar.ts`) reuses that identical guard rather than inventing a separate Play-Type check,
and re-runs `runMonthSearch()` for whichever month/year the mounted `CalendarController` currently
reports. Wired into `device.ts`'s `changechannel()` right alongside the existing Rule-dropdown refresh.
See `docs/window-ui/SRS.md` FR-7.8.4 v1.21 / `DESIGN.md` v1.21.

## Channel change during Playback: the Calendar-data refresh above was only 1 of 5 things that needed to reset

Immediately after the fix above shipped, the user came back with the complete scenario they actually
needed: switching `#channel` while Play Type is Playback should (1) refresh the Calendar's
highlighted days for the new channel — the fix above — plus (2) hide `#timeline`, (3) reset
Overlapped Id and hide its UI, (4) reset Manual Start/Manual End Time and hide their UI, and (5) stop
the player, since it may still be playing/paused on the *previous* channel's recording.

The interesting design question was scoping: FR-7.1–FR-7.7's manual Playback flow has its own
Overlapped Id (`#overlapped_id_area`) and Start/End Time (`#start_date`/etc.) — should (2)-(5) reset
those too, or only this Calendar panel's equivalents? Resolved by checking which targets actually
have a show/hide mechanism to reset: `#timeline` and the player instance are genuinely **shared**
between both Playback UIs (one element, one player, regardless of which flow last drove them), so
(2) and (5) run whenever Play Type is Playback, unconditional on SUNAPI state. But the manual flow's
`#overlapped_id_area`/`#start_date`/`#end_date`/etc. are static, always-visible field-rows with
**no** show/hide toggle at all — they're core permanent controls, not a progressively-revealed
search result like this Calendar panel's own `#calendar_search_area` (hidden until FR-7.8.4's first
month search resolves). "Hiding" fields that were never hideable would be inventing new behavior
nobody asked for, so (3) and (4) apply only when this Calendar panel is actually visible (SUNAPI On).

Implementation replaced the previous entry's `refreshCalendarSearchForChannelChange()` with a
broader `resetPlaybackSearchStateForChannelChange()` (`playbackCalendar.ts`) doing all 5 steps, same
call site in `device.ts`'s `changechannel()`. One real wrinkle found while implementing it:
`runMonthSearch()` (FR-7.8.4) already always re-shows `#calendar_search_area` once its own fetch
resolves, by original design — completely reasonable for its two pre-existing callers (initial
mount, month navigation), but it would have silently undone this new function's own step-4 hide a
moment later, since re-fetching the month for the new channel is itself the tail end of this same
reset. Fixed by giving `runMonthSearch()` a `revealSearchArea` parameter (default `true`, so both
pre-existing callers are untouched) and passing `false` from this new function's own re-fetch call —
refreshing highlighted days for the new channel should never re-reveal controls that have nothing to
show yet, since no day has been clicked for that channel.

See `docs/window-ui/SRS.md` FR-7.8.6 v1.22 and `DESIGN.md`'s new flow diagram (v1.22) for the full
implementation.

## Moving Rule into `#calendar_search_area` surfaced a day-click-vs-hidden-container race the previous entry's reset introduced

Right after the 5-part channel-change reset above shipped, the user asked for a smaller, related fix:
`#event_rules_type` (the Rule dropdown) lived in its own field-row next to `#event_rules_language`,
both appearing the instant the Calendar panel opened. That's correct for Language (a device-wide
`attributes.cgi` setting), but Rule is actually a Timeline search *filter* — read at day-click time by
`runOverlappedAndTimelineSearch()` exactly like Overlapped Id and Manual Start/End Time. The user
wanted it to appear at the same moment as those fields (once the Calendar has loaded, not immediately
on panel open) and positioned visually right before Overlapped Id.

The fix was structural, not behavioral: move `#event_rules_type`'s markup into `#calendar_search_area`
(same id, same `getDynamicRules()` population, unaffected by DOM position), positioned first. Since
that container already had exactly the show/hide timing being asked for (hidden until FR-7.8.4's month
search resolves, hidden again by the previous entry's FR-7.8.6 channel-change reset), the move alone
satisfied both the timing and positioning requests with no new visibility logic needed.

But this exposed a genuine, previously-latent bug from the *previous* entry's own reset:
`#calendar_search_area` is deliberately left hidden after a channel change until the next month
navigation re-reveals it (so the reset doesn't immediately undo itself). A highlighted calendar day,
however, stays clickable the entire time, completely independent of that container's own visibility —
`onCalendarDayClick()` never checked it. Before this fix, clicking a day right after a channel change
(with no month navigation in between) would populate Rule/Overlapped Id/Manual Start-End Time into a
still-`display:none` container: the underlying state (player.overlappedId, the search results) would
all be correct, but the user would see nothing, since the whole thing was invisible. This was a real,
if narrow, timing window created by the previous entry's own fix, not a pre-existing issue — it only
became reachable once `#calendar_search_area` could be left hidden across a day click at all (before
that entry, the container was shown once early and never hidden again for the rest of the session).

Fixed with one line: `onCalendarDayClick()` now unconditionally re-shows `#calendar_search_area` as
its very first step, before touching any of the fields inside it. Cheap and idempotent when the
container was already visible (the common case — a month navigation almost always precedes a day
click), and correct in the one case it wasn't. See `docs/window-ui/SRS.md` FR-7.8.2/FR-7.8.5 v1.23 and
`DESIGN.md`'s corresponding note.

## Rule dropdown had no `change` listener at all -- changing it silently did nothing until the next day click

Immediately after the Rule-move entry above, the user pointed out the actual functional gap it made
visible: `#event_rules_type`'s value was only ever read inside `runOverlappedAndTimelineSearch()`, at
day-click time. Changing the dropdown afterward — say, narrowing an already-searched day down to one
specific Rule — had zero effect; the `#timeline` results already on screen (from whatever `Type` was
selected at the last click) just sat there stale until the user clicked a day again. Reported directly
by the user with the real `recording.cgi?msubmenu=timeline...&Type=All` request, pointing out `Type`
should reflect the Rule dropdown's current selection.

Fixed by splitting `runOverlappedAndTimelineSearch()` into three pieces: `buildCalendarSearchTimeRange()`
(the existing `#calendar_start_date`/time + GMT-conversion logic, now shared, returning `null` when no
day has been clicked yet so callers can silently no-op), `runCalendarTimelineSearch()` (just the
`getTimeline()` call + `updateTimeline()` redraw, using whatever Overlapped Id/date range/Rule are
currently set), and `runOverlappedAndTimelineSearch()` itself (day click) now just calls
`getOverlappedIdList()` first — same digest-auth-race sequencing as before, see the `runMonthSearch()`/
`getOverlappedIdList` entries above — then delegates to `runCalendarTimelineSearch()` as its tail step.
`#event_rules_type` gained a `change` listener calling `runCalendarTimelineSearch()` directly.

One deliberate scope decision: a Rule change does **not** re-fetch Overlapped Id. Overlapped Id
identifies which overlapping recording session to search within, entirely independent of the
Timeline's own `Type` filter — re-fetching it on every Rule change would just be a wasted, redundant
request for data that hasn't changed. See `docs/window-ui/SRS.md`/`DESIGN.md` FR-7.8.2 v1.24.

## v2.0 Playback search redesign: "move Manual Start/End Time into the widget" turned into retiring FR-7.1-7.3's entire manual search UI

The user's original 5-item request (screenshot of the live Calendar panel) looked scoped to the
Event Timeline widget alone: fix cross-channel leakage (the entry above), make its 1H/6H/1D/1W/1M/1Y
buttons trigger a real re-fetch, and move "Manual Start Time"/"Manual End Time" into the widget as
"Selected Time." Reading the existing code suggested `#start_date`/`#end_date` (FR-7.1's manual
flow) served two roles at once — typed search-range input for `search_overlapped_id()`/
`search_date()`/etc., *and* the display overwritten by a timeline item click — so a clarifying
question was asked about how to handle the search-input role if the fields moved.

The user's answer reframed the whole feature: *"start_time isn't a search feature ... search should
default to 1 day, using the timeline's own preset buttons."* This wasn't just answering the question
asked — it asserted the *target* design directly, which turned out to mean `#start_date`/`#end_date`
were never meant to be a search-range input at all in the intended design, only ever the click-to-
play display (their apparent dual-role in the *existing* code was incidental, not something to
preserve). Tracing every call site confirmed the real scope: `search_overlapped_id()`/
`search_date()`/`search_oneday_timeline()`/`search_three_month_timeline()`/
`search_timeline_by_range()`/`runTimelineSearch()`/`onchangestarttime()`/`onchangeendtime()`/
`onchangesupportendtime()` — essentially all of FR-7.1-7.4 — had no reason to keep existing once
`#start_date`/`#end_date` were retired, since that was their *only* remaining role after the display
role moved to the widget.

Given the size of what this implied (retiring ~9 functions and ~10 markup elements, unifying two
previously-separate Playback UIs onto one search mechanism, and — discovered only by grepping test
files — rewriting roughly 40 Playwright assertions across `video-playback-audio.spec.ts` (29 refs),
`event-timeline.spec.ts` (its `openNewPageWithTimeline()` helper and TC-3/TC-9), and
`playback-calendar.spec.ts` (TC-28/31/32/34/36)), this went through `EnterPlanMode` before any code
changed — the plan called out the scope explicitly rather than silently expanding a "move a UI
element" request into a UI-removal one. Two more targeted questions during planning (the preset
buttons' anchor point — "now," confirmed by the user — and whether to preserve open-ended/no-End-
Time playback — yes, confirmed) filled in the remaining design gaps before implementation started.

**What landed**: both Playback UIs (manual FR-7.1, Calendar FR-7.8) now source their search range
from one mechanism — a default "1 day ending now" search auto-fires the moment either panel becomes
visible (`playback.ts`'s `updateManualPlaybackPanelVisibility()`, mirroring
`playbackCalendar.ts`'s existing `panelInitialized` pattern), and the Event Timeline's own preset
buttons re-fire that same search for `[now-preset, now]` on click via a new `onRangePresetSelect`
callback (`docs/event-timeline-component/SRS.md` FR-5 v2.0) — the component still makes no network
calls itself (NFR-1 intact), it only hands the caller `Date` math. "Selected Time" (FR-13) is the
widget's own input pair, used by `onSelect` (item click) and a new `onSelectedTimeChange` (manual
edit) alike, string-based (`YYYY-MM-DD`/`HH:mm:ss`) to avoid a new timezone-conversion surface — the
widget never becomes SUNAPI/GMT-aware, `playback.ts` still owns all of that. A genuine latent bug
surfaced and got fixed as a side effect, not a separate task: the old `onSelect` handler always
wrote to `#start_date`/`#end_date` (the *manual* flow's ids) regardless of which Playback UI was
actually showing, so selecting an item while the Calendar panel was active silently updated hidden,
wrong fields the entire time this feature existed. One canonical Selected Time, owned by the widget
both flows share, makes that class of bug structurally impossible now.

Since the widget is destroyed and rebuilt on every search (`docs/event-timeline-component/`'s own
"not idempotent by design," unchanged), Selected Time would otherwise reset to "now, no end" on
every single refresh (a Rule change, a preset click, ...) — `playback.ts`'s `lastSelectedTime`
persists the last real selection and re-applies it via `setSelectedTime()` right after each remount,
the same general pattern already used for the SUNAPI/GMT-agnostic split elsewhere in this codebase.

See `docs/window-ui/SRS.md`/`DESIGN.md` v2.0, `docs/event-timeline-component/SRS.md`/`PRD.md`/
`DESIGN.md`/`TC.md` v2.0, and the plan file this session used
(`functional-seeking-milner.md`) for the full implementation.

## v2.0's auto-fired search surfaced two real bugs that a user-triggered button had always masked

Turning FR-7.1's manual search from "a button the user clicks" into "a search that fires
automatically the instant Playback mode is entered" (the v2.0 redesign above) exposed two real,
pre-existing assumptions in `search_overlapped_id()`'s own logic that a human clicking a button had
always incidentally satisfied, but an unconditional auto-fire does not:

1. **`state.deviceInformation.attributes.MaxChannel` threw when read before it existed.**
   `state.deviceInformation.attributes` is only populated deep inside `initSunapiManager()`'s own
   ~6-7-request async chain (`device.ts`) — that function is fire-and-forget (`void`, no Promise),
   so `runManualTimelineSearch()`'s very next line, checking `Number(state.deviceInformation
   .attributes.MaxChannel) === 1` to decide whether to omit the `channel` argument for single-
   channel cameras, read `undefined.MaxChannel` and threw on this function's *first-ever* call each
   session. The original `search_overlapped_id()` has the exact same code, but a human only ever
   clicked it well after SUNAPI had already finished initializing via the checkbox flow, so the race
   was never actually reachable in practice. Caught by the (pre-existing) try/catch, so the visible
   symptom wasn't a crash — the search silently never ran, and `#timeline` never populated. Fixed
   with optional chaining (`state.deviceInformation.attributes?.MaxChannel`), falling through to the
   `else` branch (explicit `channel` argument) when not yet loaded — the same behavior every
   multi-channel device already takes.
2. **Auto-firing before any device is even selected surfaced real connection-error popups.**
   Switching Play Type to Playback is a perfectly normal thing to do *before* picking a device row
   (e.g., exploring the radio buttons first) — `state.getSelectedPlayer()` still returns a real,
   non-null player element in that state, just with an empty `hostname`. Auto-firing
   `initSunapiManager()`/`getOverlappedIdList()` against that blank device surfaced real
   `SunapiError`/`RTSPOverWebSocketBaseError`/connection-failure `popup()` calls from deep inside
   `initSunapiManager()`'s own chain, for a state that was never actually an error — found live via
   Playwright (`#myModal` intercepting a later, unrelated click). A user-triggered button never hit
   this either, for the same reason as bug 1: nobody clicks "Search Overlapped Id" before selecting
   a device. Fixed with a guard in `updateManualPlaybackPanelVisibility()`:
   `player !== null && player.hostname` before firing. Known remaining gap, not chased further
   (no test needs it, and every realistic flow selects a device before touching Play Type): if the
   user picks Playback *before* a device, the guard correctly skips the auto-search, but nothing
   currently re-triggers it once a device is picked afterward — a manual mode switch (Live, then
   back to Playback) would still self-heal, since `manualPanelInitialized` only flips `true` on the
   guard's success branch.

The general lesson: converting a user-gated action into an automatic one doesn't just change *when*
it runs, it removes every implicit precondition a human satisfied by the sheer act of choosing to
click it — both of these were "obviously fine" as written for a decade of manual clicks and only
became reachable the moment the click was removed.

## `#seeking_date`/`#seeking_time` retired: unified into the shared `#timestamp_date`/`#timestamp_time` readout

Legacy `window.ts` has two functionally-identical but separately-implemented read-only current-
position readouts in `ontimestamp()`: `'live'` mode lazily creates `#timestamp_date`/`#timestamp_time`
in `#live_control`; `'playback'` mode writes to a separate, always-present static `#seeking_date`/
`#seeking_time` pair instead. `src/shared-v2/` ported both mechanisms faithfully at first. The user
asked, across several messages, to fully unify these into one pair — `playback.ts` now has a single
`updateTimestampReadout(dateStr, timeStr)` helper (lazily creates `#timestamp_date`/`#timestamp_time`
in `#live_control` exactly like `'live'` mode always did) that both `ontimestamp()` cases call, and
the Event Timeline's `onCustomTimeSeek` (FR-14) drag-seek handler now writes into the same pair
instead of the retired `#seeking_date`/`#seeking_time`, which were removed from `window.html`/
`setupPlayback()` entirely (no longer referenced anywhere).

Two things worth remembering about how this was reached:
1. **The user's intent took several rounds to pin down exactly**, and I nearly misdiagnosed the
   underlying report as a *visibility* bug (the `#playback_video_controls` fix above, which was real
   and needed) when the user separately, explicitly wanted the two mechanisms *unified*, not just
   made visible. When a user says a field "disappeared" and a plausible visibility bug exists, that
   doesn't rule out the field also being the wrong mechanism entirely — confirm which one (or both)
   before considering it resolved. `AskUserQuestion` correctly disambiguated Live vs. Playback here,
   but the actual instruction ("route playback's readout through timestamp_date/timestamp_time") only
   arrived once the user pasted the exact legacy code block and named the target fields directly —
   worth reaching for that level of concreteness sooner when a Q&A round doesn't fully resolve intent.
2. **A "reverse playback" symptom was reported for the new drag-seek feature** ("이걸 움직여 재생하면
   역으로 재생됩니다") that I could not conclusively root-cause without real hardware (WSL2 can't
   reach real devices — see CLAUDE.md). The most plausible cause found via code review: `#speed`'s
   dropdown has negative options (`-0.25x`..`-256x`) for intentional reverse playback, and
   `changespeed()` sets `player.playSpeed` from it directly with no reset on seek — a stale negative
   selection from earlier testing would persist across an unrelated seek. Mitigated by having
   `onCustomTimeSeek` force `#speed`/`player.playSpeed` back to `'1'` on every drag-seek. This is a
   best-effort fix based on the most plausible mechanism identified, not a confirmed root cause —
   flagged as such rather than claimed fixed, since it couldn't be verified against real hardware.

## Camera playback seek silently landed on the wrong position — `useIsoTimeFormat` was never set

Reported directly by the user: dragging the Event Timeline's current-time marker (FR-14) to a new
position always resulted in playback landing on the same wrong spot, regardless of where the marker
was dropped — confirmed with two separate drags to two different targets (`16:06:22`, then
`16:37:27`), both reporting back the exact same actual playback position (`15:43:19.434`).

Root cause lives in the sibling `@melchi45/rtsp-over-websocket` package (a local `file:` dependency
here, `/mnt/e/workspace/rtsp-over-websocket`), not this repo's own code:
`RTSPOverWebSocket.ts`'s `seeking()` only updates the actual outgoing `rangeClock` for camera
devices when `player.useIsoTimeFormat` is truthy —

```ts
if (this._deviceType === 'camera') {
  if (this._useIso && this._useIso !== null) {
    this.info.media.requestInfo.rangeClock = this.seekingTime.replace(...);
  }
  // legacy: non-iso camera branch is a no-op (commented out)
}
```

— the non-ISO branch is dead code, preserved verbatim from the original legacy implementation.
Nothing in either `src/shared/` or `src/shared-v2/` ever set `useIsoTimeFormat` (confirmed by grep —
`#iso_date_time_checkbox` existed in both pages' markup but had no listener in either, one of
`src/shared-v2/`'s documented "Known dead controls"), so `_useIso` stayed `null` for the entire
session and every camera playback seek resent whatever stale `rangeClock` value already happened to
be sitting there instead of the just-requested target.

Diagnosed live, not by reading source alone: the user asked for a `console.log` at the exact
`rangeClock`-assignment site in `seeking()` first (rather than guessing at a fix), which is what
surfaced `useIso: null` alongside a `rangeClock` value that decoded to the *previous* actual playback
position, not the new seek target — proving the branch was a no-op rather than merely computing the
wrong value. Fixed in `src/shared-v2/modules/videoControl.ts` (`onchangeisodatetime()`, wired to
`#iso_date_time_checkbox`'s `change` event) by writing `player.useIsoTimeFormat` for real instead of
defaulting it on automatically — the checkbox still starts unchecked (matching legacy's own markup),
so camera playback seek requires checking it manually after this fix. See
`docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior" and `docs/window-ui/SRS.md` FR-7.7.1.

## Stop during Playback sent a real TEARDOWN but never actually stopped the `<video>` tag

Reported directly by the user: clicking Stop while playing back a recording sent a real RTSP
`TEARDOWN` and received a real response (confirmed at the wire level), but the `<video>` element
kept looping its last ~2 seconds of already-buffered MSE data forever — new segments stopped
arriving (MSE wasn't being fed), yet nothing ever paused the tag or tore down its `MediaSource`.

Root-caused live, not by reading source alone: added a console trace across the entire RTSP-close
call chain (`RtspClient.ts`'s `Disconnect()` -> the `RtspResponseHandler` branch matching the
TEARDOWN response -> `clearTransport()` -> `connectionCbFunc()` -> `StreamPlayer.close()`'s
`Disconnect` callback -> `mediaRouter.terminate()` -> `VideoTagPlayer.close()`, all in the sibling
`@melchi45/rtsp-over-websocket` package) and asked the user to reproduce with it. The trace showed
`connectionCbFunc()` throwing:

```
RTSPOverWebSocket Error: invalid input parameter type, check your input parameter type
    at set startTime (...)
    at r2.onstatechange (videoControl.ts:215:33)
    at r2.dispatchEvent (...)
    ...
    at oa.connectionCbFunc (...)
```

`videoControl.ts`'s `onstatechange()` STOPPED branch (added earlier the same day, FR-6.9 v1.26) does
`player.startTime = null; player.endTime = null;` to reset a finished playback's stale range.
`endTime`'s setter has always accepted `null` for exactly this reason — but `startTime`'s setter
(`RTSPOverWebSocket.ts`) never did, an unnoticed asymmetry (`typeof v !== 'string'` threw
unconditionally for `null`, no `v !== null` escape hatch `endTime`'s check already had). Because
this assignment happens synchronously inside a `dispatchEvent` chain invoked from deep within
`connectionCbFunc()` itself, the thrown error unwound all the way back up through it — aborting the
function *before* it ever reached the `responseDisconnectCallback` firing code near its end, which is
what `StreamPlayer.close()` awaits before calling `mediaRouter.terminate()` (i.e. the actual
`<video>`/`MediaSource` cleanup, `VideoTagPlayer.close()`). The RTSP layer had genuinely finished
(TEARDOWN sent, response received, `currentState` transitioned) — the break was entirely downstream
of that, in an event-dispatch side effect nobody expected to be able to throw.

Two fixes, one in each repo:
- `@melchi45/rtsp-over-websocket`'s `startTime` setter now accepts `null` (`_startTime`'s type
  widened to `string | null | undefined`), matching `endTime`'s existing, correct behavior — see that
  package's own `MEMORY.md`.
- `videoControl.ts`'s STOPPED branch now also gates the `startTime`/`endTime` reset on
  `playType === PLAYBACK` (Live never sets these fields, so there's nothing to reset) and wraps it in
  its own `try`/`catch` — the exact same defensive pattern this branch's own
  `#timestamp_date`/`#timestamp_time` `.remove()` calls already use, documented right above it in
  `docs/window-ui/SRS.md` FR-6.9, for the identical failure class (a throw here aborts every
  button-state reset that follows it). Belt-and-suspenders: the root cause is fixed upstream, but this
  branch shouldn't be one throw away from silently breaking Stop again either.

`connectionCbFunc()`'s own `catch {}` (silent, no logging) is what let this go unnoticed for as long
as it did — upgraded to `console.error` alongside the diagnostic trace, and left that way rather than
reverted, since a swallowed exception here has real user-visible consequences and deserves to be
loud. See `docs/window-ui/SRS.md` FR-6.9 v1.27 and `docs/window-ui/DESIGN.md` v1.38.

**Follow-up (same day, v1.28)**: once Stop was fixed to actually stop, the user asked for a small UX
change on top of it — a subsequent plain Play should resume from where Stop was clicked, not require
picking a fresh Selected Time/timeline range every time. Their first instinct was to source that
resume point from the Event Timeline's Selected Time *end* fields (`#selected_end_date`/
`#selected_end_time`) — worth noting because those track the *originally selected search range's*
end, not the actual position playback had reached when Stop was clicked; the two can diverge
significantly (dragging the FR-14 marker around, or simply letting playback run past the searched
range's own end). They self-corrected to the right source before any code was written:
`#timestamp_date`/`#timestamp_time`, the live readout `playback.ts`'s `updateTimestampReadout()`
keeps in sync with the actually-playing position on every `timestamp` event. `onstatechange()`'s
STOPPED branch now reads those two fields' `.value` *before* removing them (same line that already
did the removal), and uses `${date}T${time}Z` as the new `startTime` when both are present, `null`
otherwise (e.g. stopped before the first `timestamp` event ever arrived this session). `endTime`
stays unconditionally `null` either way, so a resumed Play plays forward indefinitely rather than
staying bound to whatever range was originally searched for. See `docs/window-ui/SRS.md` FR-6.9
v1.28 and `docs/window-ui/DESIGN.md` v1.39.

## `#speed` never reflected a device-corrected RTSP `Scale`

Reported directly by the user with a real RTSP transcript: requesting `0.75x` playback speed sent
`Scale: 0.75` in the `PLAY` request, but the device's `200 OK` response echoed back `Scale: 1` — it
had clamped/rejected the requested speed and applied a different one instead. Nothing anywhere in
`@melchi45/rtsp-over-websocket` parsed a `Scale` header off an incoming response at all (confirmed by
grep — `Scale` only ever appeared in *outgoing* request-building code), so `#speed` kept showing
`0.75x` and `player.playSpeed` kept reporting `0.75` even though the device was actually playing at
`1x` — a real, silent UI/device desync with no existing mechanism to correct it.

Fixed entirely in the sibling package (this repo only adds a listener):
- `RtspClient.ts`'s `parseRtspResponse()` now parses a `Scale` header the same way it already parses
  `Session`/`Transport`/`RTP-Info` (`RtspResponseData.Scale`), threaded through
  `RtspClientErrorEvent.scale` into the three `RtspResponseHandler()` branches that represent a real
  `PLAY`-method response ("RTSP Play Streaming", "RTSP Seek Streaming" — covers seek/speed/forward/
  backward alike — and "RTSP Resume Streaming"; the `PAUSE`-method branch is untouched).
  `RTSPOverWebSocket.ts`'s `onRTSPOverWebSocketError()` `'0x0000'` case self-corrects `_playSpeed`
  from it when present and different from the requested value, then dispatches a new `changespeed`
  custom element event — matching this class's existing `change<Property>` pattern (`changetimezone`,
  `changeport`, etc.).
- The numeric-value -> named-speed-entry lookup previously inline in `set playSpeed(v)` was extracted
  into a private `resolvePlaySpeedEntry()` (legacy truncation quirks preserved verbatim) so the
  self-correction path can resolve the device's reported value without going through the public
  setter, which would re-send the request via `speed()` and just create a request/response loop —
  the self-correction must be silent from the RTSP layer's perspective, only observable locally.
- `wisenet-camera-discovery`'s `playback.ts` gained `onchangespeed()`, wired in `playerEvents.ts`
  next to `changetimezone`/`changeport`, updating `#speed`'s displayed value to match. See
  `docs/window-ui/SRS.md` FR-7.5 v2.23 and `docs/window-ui/DESIGN.md` v1.40.

## `#speed` still showed a stale speed after the v2.23 device-Scale self-correction fix

A follow-up to "`#speed` never reflected a device-corrected RTSP `Scale`" above. Reported directly
by the user with another real RTSP transcript, `Scale: 1.000000` requested and echoed back in the
`200 OK` this time -- not a clamped/rejected value, plain normal-speed playback -- yet `#speed`
still showed `0.25x`. Tracing the entire v2.23 callback chain end-to-end (`RtspClient.ts`'s `Scale`
header parsing -> the unconditional `errorCallbackFunc` call in the matching `RtspResponseHandler()`
branch -> the direct, unwrapped `info.callback.error` reference threaded through
`StreamPlayer.ts`/`RtspClient.SetErrorCallback()` -> `onRTSPOverWebSocketError()`'s `'0x0000'` case)
found no dropped step anywhere -- `error.scale` reliably arrives intact.

The actual bug was in `src/shared-v2/window.html`, not the callback chain: `#speed`'s `<option>`
list had no `selected` attribute on any entry, so a native `<select>` defaults to whichever
`<option>` comes first in DOM order -- `0.25x`, not `1x`. That default silently disagreed with
`RTSPOverWebSocket.ts`'s own internal `_playSpeed` default (`speed_1x`, value `1`). Since v2.23's
self-correction only dispatches `changespeed` when the device's echoed `Scale` *differs* from
`_playSpeed`, a fresh page load or a brand-new playback open -- where the device predictably echoes
back `Scale: 1`, matching `_playSpeed`'s already-`1` default -- never produced a mismatch for it to
catch. `#speed`'s wrong HTML-level default was therefore never touched by any code path, and stayed
on `0.25x` indefinitely regardless of how many times a correctly-`1x` PLAY response came back.

Fixed with one attribute: `<option value="1">1x</option>` now carries `selected`, matching
`_playSpeed`'s own programmatic default. `src/shared/window.html` has the identical missing-
`selected` issue in its own `#speed` markup -- left as-is, since that tree is untouched by this
reimplementation (see CLAUDE.md).

See `docs/window-ui/SRS.md` FR-7.5 v2.27 and `docs/window-ui/DESIGN.md` v1.44.

## Channel change during Playback stopped refreshing the Calendar — an unguarded `stop()` call aborted the rest of the reset function

Reported symptom: after switching `#channel` while in Playback + SUNAPI-on mode, `recording.cgi`'s
`msubmenu=calendarsearch` request (the Calendar's highlighted-recorded-days refresh) never fired at all —
confirmed by the user watching network traffic directly.

Root cause: `playbackCalendar.ts`'s `resetPlaybackSearchStateForChannelChange()` (called unconditionally from
`device.ts`'s `changechannel()`) calls `state.getSelectedPlayer().stop()` partway through, unguarded, followed
by the Calendar-refresh steps (`runMonthSearch()` etc.) later in the same function — all inside one shared
`try`/`catch` at the function's own top level. `RTSPOverWebSocket.stop()` throws `RTSPOverWebSocketError` 0x1000
("player object is not exist") whenever the element's internal `player` instance hasn't been created yet — which
only happens lazily inside `play()` — so changing channel *before ever clicking Play* for the currently selected
device (e.g. picking a channel while just browsing the Calendar, never having started playback) threw here, and
the function's own outer `catch` swallowed it silently, skipping every step written after `stop()` — including
the `getCalendarSearch()` re-fetch that was supposed to refresh the Calendar for the new channel.

This is the same general failure class as several fixes already made this session on the
`@melchi45/rtsp-over-websocket` side (an unguarded call that can throw, sitting mid-function, silently aborting
every step written after it) — just on this repo's own calling code this time, not the vendored player library.

Fix: wrapped the `stop()` call in its own local `try`/`catch` (logging and continuing) so a harmless "nothing to
stop yet" failure can't abort the rest of the channel-change reset. Matches this codebase's existing pattern for
"a throw here would abort every step below it" bugs — see `videoControl.ts`'s `onstatechange()` STOPPED-branch
guards (FR-6.9).

See `docs/window-ui/SRS.md` FR-7.8.6 v2.28 and `docs/window-ui/DESIGN.md` v1.45.

## `#iso_date_time_checkbox`/`player.useIsoTimeFormat` removed — the underlying property no longer exists

FR-7.7.1 (v2.19) originally wired this checkbox to work around a real camera drag-seek bug in
`@melchi45/rtsp-over-websocket`'s `seeking()`. DESIGN.md v1.37 already established the actual fix
landed entirely in that package, not in this checkbox's wiring, which stayed "correct but no longer
load-bearing." A further review this session (the user asking "isn't `_useIso` unnecessary?" while
auditing that package's `rangeClock`/`generateRTSPURL()` construction for possible consolidation)
found `_useIso === true` was a dead `// TODO: camera iso time style generate (legacy: unimplemented)`
stub in `generateRTSPURL()`'s camera branches — checking this box could produce a URL with no
start/end embedded in the path at all — and its only real nvr-side effect (millisecond-fraction
inclusion in the outgoing `rangeClock`) had no known real-device rationale.

`@melchi45/rtsp-over-websocket` removed `_useIso`/`useIsoTimeFormat` entirely and made every former
`false`-branch site behave the way `true` always did (see that package's own `MEMORY.md`). With the
underlying property gone, `#iso_date_time_checkbox`/`onchangeisodatetime()` (`videoControl.ts`) are
removed from `src/shared-v2/` — there is nothing left for them to control. `src/shared/`'s own copy of
this checkbox was never wired to anything to begin with (confirmed by grep, same as always) and stays
untouched, per this repo's own out-of-scope convention for that tree.

See `docs/window-ui/SRS.md` FR-7.7.1 v2.29 and `docs/window-ui/DESIGN.md` v1.46.

## Frame-step buttons crashed on a null player mid-stream — root cause was in `@melchi45/rtsp-over-websocket`, fix landed on both sides

Reported by the user from a live browser console trace: clicking `#forward` (FR-6.11) repeatedly
during camera playback eventually threw `TypeError: Cannot read properties of null (reading
'forward')`, surfacing in this repo at `videoControl.ts:68`'s `forward()` catch block, but rooted
several layers down in `@melchi45/rtsp-over-websocket`'s `MediaRouter.ts`. The user also noticed
Pause/Resume flipping to "playing" state around the same crashes — a real but separate symptom
(the camera's own Play/Pause ACKs for the forward-then-auto-pause step-request pair), not the cause;
see that package's own `MEMORY.md` entry for the full trace connecting the two.

Root cause: `MediaRouter.ts`'s `onWaiting()` (RTP-packet-loss handler) can `close()` and null its
internal player at any time video packets are reported lost (privacy/covert-mode teardown, gated on
`supportCovertAndOff`) — independent of the step-request state machine `forward`/`backward` reason
about. Those two `sendCommandData()` cases used a non-null assertion instead of a guard, so a step
click landing in that window crashed instead of no-op-ing.

Fixed in `@melchi45/rtsp-over-websocket` (both halves needed, not just the null-guard): the
`forward`/`backward` cases now guard on `player !== null` like every sibling case; separately,
`onWaiting()`'s `0x0107` notice now carries a `playerClosed: boolean` field, forwarded onto the
public `'waiting'` DOM event. This repo's half: `videoControl.ts`'s `onWaiting()` (previously a
debug-log-only no-op — FR-6.10) now disables `#forward`/`#backward` when it sees
`waiting.detail.playerClosed === true` for `media === 'video'`. No matching re-enable was added
here — the next `'statechange'` `PLAYING` event (already handled by `onstatechange()`'s existing
FR-6.9 logic once a new frame recreates the decoder) already re-enables both buttons for
`PLAYBACK`, so nothing else needed to change on this side.

See `docs/window-ui/SRS.md` FR-6.11 (this session's addendum) and `docs/window-ui/DESIGN.md`'s
"Deviations from legacy behavior" for the `src/shared-v2/`-side detail, and
`@melchi45/rtsp-over-websocket`'s own `MEMORY.md`/`docs/player/03-mediaSession-core-video.md` for
the underlying library fix.

## Frame-step buttons still flooded overlapping `forward()` calls after the null-crash fix above — rapid clicks/held-key repeat race a single shared step state machine

Direct same-day follow-up to the entry above, from a second live console trace taken right after
that fix shipped: the null-player `TypeError` was confirmed gone, but the trace showed a new
pattern — dozens of `[forward] request` log lines per second for several seconds straight,
`currentTimestamp` advancing by only ~50-100ms between each. Too fast and too regular to be
discrete human clicks; almost certainly a focused `#forward` button's held-key auto-repeat (Chrome
re-fires `click` on each repeated keydown while Space/Enter is held on a focused `<button>`), or
rapid manual re-clicking during testing.

Asked the user whether this was intentional stress-testing or a real problem to fix; they asked
for a fix rather than treating the flood as expected. Root cause: `@melchi45/rtsp-over-websocket`'s
`MediaRouter.ts` step state (`stepFlag`/`stepCmd`/`stepStatus`) is a single machine shared between
`forward()` and `backward()`, not one per direction — nothing in this repo's `videoControl.ts` (or
that library) previously stopped a second click from firing while a step was still in flight, so
overlapping calls could stomp which direction the in-flight step resolves as, and in the worst case
(held key) queue up an unbounded RTSP request flood.

Fixed entirely on this repo's side (no `@melchi45/rtsp-over-websocket` change needed this time):
`videoControl.ts`'s `forward()`/`backward()` now disable both `#forward`/`#backward` immediately
after a *successful* call — placed after the call, not before or in the `catch`, so a click
rejected for the wrong `playType` (still throws) never leaves the buttons stuck disabled with no
event left to re-enable them. Re-enabled by `onstatechange()`'s `STEP` case (this step actually
completed — previously only touched `#resume_button`/`#capture_button`/`#capture2_button`) or its
existing `PLAYING` case (already covers the v2.31-fix's stalled/player-teardown path above, so no
separate handling was needed there).

See `docs/window-ui/SRS.md` FR-6.11/FR-6.10 v2.32 and `docs/window-ui/DESIGN.md` v1.49.

## The debounce above still let a null-player crash through — an unrelated Pause ack could re-enable step buttons mid-buffer-refill, closed with a dedicated player-availability event

Direct same-day follow-up, from a fresh live console trace taken right after the debounce fix
above shipped: `backward()` still hit `Cannot read properties of null (reading 'backward')`, this
time after five successful backward steps and an RTSP `'Pause'` ack.

Root cause, worked out with the user: the debounce (disable-on-click, re-enable-on-STEP/PLAYING)
only closes the race *between a click and its own step's completion*. It does nothing about a
*second*, independent race: a step's own auto-`pause()` (`onRTSPOverWebSocketStep('complete')`,
`@melchi45/rtsp-over-websocket`) triggers a real PAUSED ack, and `onstatechange()`'s PAUSED case
*legitimately* re-enables the step buttons on any PAUSED (needed so a user who manually pauses,
not mid-step, can still start stepping) — but that PAUSED ack can arrive while a *separate*,
still-in-flight buffer-refill re-seek (triggered by an *earlier* step exhausting its local frame
buffer, via the same `stepRequestCallback('request', ...)` mechanism the very first click's
`stepRequest()` uses — not "first click only," as `@melchi45/rtsp-over-websocket`'s own docs
previously undersold it) still has `MediaRouter.player` null. There is no ordering guarantee
between two independently-timed async completions, so no amount of gating on `'statechange'`
readyState alone can close this — confirmed by asking the user directly whether the null-player
window itself could be eliminated: not at the object level (a new decoder can only be constructed
once new stream data confirms its parameters), so the fix instead had to make the *UI* provably
race-free regardless of event ordering.

Fixed with a new signal from `@melchi45/rtsp-over-websocket`: `MediaRouter.ts`'s `player`
getter/setter now fires a `playerAvailabilityCallback` on every null <-> non-null transition
(covering *both* ways it goes null — `onWaiting()`'s covert-mode teardown, and `initVideoPlayer()`
from `stepRequest()`/the `resume`/`seek` commands — since every internal assignment already went
through this one setter), forwarded as a new public `'playerstatechange'` DOM event. This repo's
`videoControl.ts` tracks it as a module-level `playerAvailable` flag (`onPlayerStateChange()`) and
routes every place that would enable `#forward`/`#backward` (`onstatechange()`'s PLAYING/PAUSED/
STEP cases) through a new shared `updateStepButtonsEnabled(playType)`, which only enables when
`playerAvailable && playType === PLAYBACK` — a plain synchronous check at the moment of each
enable attempt, not a race between two event streams. The earlier v2.31 fix's `onWaiting()`-
specific `playerClosed` disable was removed as fully redundant (same underlying setter call now
covered generically, and more correctly — the old special-case had no protection against a later
PAUSED/PLAYING/STEP re-enabling before the player actually came back).

See `docs/window-ui/SRS.md` FR-6.11/FR-6.10 v2.33 and `docs/window-ui/DESIGN.md` v1.50, and
`@melchi45/rtsp-over-websocket`'s own `MEMORY.md` for the library-side signal.

## Step buttons could still get stuck disabled after the player-availability fix above — added a frame-render fallback instead of chasing event ordering further

Direct same-day follow-up, reported by the user in plain terms: "Forward/Backward 버튼이
disabled 되고 영상이 보였는데도 여전히 disabled 입니다. 영상이 보이면 다시 해제 해야 합니다."
(the buttons got disabled and stayed that way even once video was visibly playing again).

The v2.33 fix (`playerAvailable`, sourced from `'playerstatechange'`) is correct in principle, but
depends on `'playerstatechange'`/`'statechange'` events being processed in a particular relative
order across two independently-dispatched event streams — exactly the class of problem v2.33 itself
was fixing between PAUSED and player-availability. Chasing this further with *more* event-ordering
logic would just relocate the same risk rather than remove it.

Fixed instead with a self-correcting fallback that doesn't depend on ordering at all:
`ontimestamp()`'s (`playback.ts`) `'playback'` case now calls a new `onPlayerFrameRendered(playType)`
(`videoControl.ts`) on every rendered frame, which unconditionally forces `playerAvailable` back to
`true` and re-runs `updateStepButtonsEnabled()`. The reasoning: a frame actually being decoded and
rendered is direct, first-hand proof a live player instance exists *right now* — stronger and
simpler evidence than any inference from a sequence of state-change events, and impossible to get
out of order relative to itself. This is additive, not a replacement — `onPlayerStateChange()`
still does the prompt disabling the moment the player actually goes away; this only ever pulls the
flag back to `true`, and only when there's real proof.

See `docs/window-ui/SRS.md` FR-6.11/FR-6.10/FR-7.7 v2.34 and `docs/window-ui/DESIGN.md` v1.51.

## `#forward`/`#backward` stuck disabled forever on some cameras — real fix landed in `@melchi45/rtsp-over-websocket`

Reported live: after stepping, `#forward`/`#backward` never re-enabled, with no crash and no
RTSP-level error visible in either the console or `#rtsp`. The root cause was entirely on the
`@melchi45/rtsp-over-websocket` side — `StepBufferList.setBufferingLength()` never guarded against a
`NaN` input (a camera whose SDP has no optional `a=framerate:` line leaves `videoInfo.framerate`
`undefined`, and `undefined * 4` propagated as `NaN` forever, since `NaN` fails every clamp
comparison) — so a step's local frame buffer could never reach its (nonsensical, unreachable)
target size, `stepStatus` never reached `'complete'`, and the `STEP` statechange this app's own
`updateStepButtonsEnabled()` relies on to re-enable the buttons never fired. See that package's own
`MEMORY.md` for the full chain.

Temporary `console.log` diagnostics were added to `videoControl.ts`'s `onPlayerStateChange()`,
`onPlayerFrameRendered()`, and `onstatechange()`'s `STEP` case while investigating (real
`console.log`, not `changedebug()` — that only writes to the `#debug` textarea, invisible unless
that panel is open, so it wouldn't have shown up in the console trace the user was pasting). Left in
place for now, same reasoning as the upstream package's own diagnostics — cheap to keep, worth
confirming the real fix against the actual reporting device before stripping them.

## `gettimezonestring()`'s half/45-minute GMT offset bug (`src/shared-v2/` only)

`src/shared/window.ts`'s original `gettimezonestring()` (line ~2689) and `src/shared-v2/modules/
helpers.ts`'s port of it both built a SUNAPI-ready `±HH:MM` offset string by pattern-matching the
input rather than actually computing minutes. The "is this a 30-minute zone" regex
(`/\d*.?(\w{2})?/`) has every component optional, so it matches literally any string including the
empty one — the `"30"` branch it guarded was unreachable dead code, and every half-hour-offset
timezone (GMT+05:30, GMT-03:30, GMT+09:30, ...) silently rendered with `:00` minutes. Positive
offsets also came out with no `:` separator at all (`+0500`, not `+05:00`) since the original only
added the colon in the zero/negative branch. This fed straight into `moment(...).utcOffset(...)`
in `playback.ts`'s `formatManualSearchTime()`/`formatTick()` and `playbackCalendar.ts`'s
equivalent, so selecting a half-hour timezone silently shifted real SUNAPI search queries by up to
30 minutes.

A previous session had already found this (see the comment history at `helpers.ts`) but
deliberately preserved it bug-for-bug, since it wasn't listed in `docs/window-ui/DESIGN.md`'s
"Deviations from legacy behavior" and the equivalence-testing convention is to not "fix" undocumented
differences. The user later pasted a full Windows 101-entry GMT timezone list and asked directly
how to make `_gmt` (which behaved like a plain int) support real GMT offsets, which is the trigger
to actually fix it. Rewrote `gettimezonestring()` to compute `HH`/`MM` straight from the fractional
hour value (`Math.floor`/remainder×60) instead of regex-sniffing the input — correct for any
offset, not just 30-minute ones. Also fixed `device.ts`'s camera-reported-timezone parser (the
`dateInfo.TimeZoneIndex` branch), which had the same class of bug: it added a flat `+0.5` for any
non-zero minute part, which is wrong-signed for negative offsets (GMT-03:30 became `-2.5`, not
`-3.5`) and indistinguishable between 30- and 45-minute zones; now computed as a sign-aware
`hours + minutes/60`. Added the one 45-minute zone missing from `window.html`'s `#timezone` list
(`GMT+05:45`, Kathmandu, `value="5.75"`).

`src/shared/window.ts`'s original is left with the bug untouched — it's a frozen source tree per
repo convention, and this fix is `src/shared-v2/`-only. Checked `tests/window-ui-equivalence/`'s
TC-11 (the only spec touching `#use_gmt`/`#timezone`) before changing anything: it only asserts
`#timezone`'s own `value`/`disabled` DOM state, never the resulting query string, so this fix
needed no test rewrite — just a DEVIATION note added to TC-11's row and DESIGN.md's deviations
list so a future test targeting the query string itself doesn't get written expecting parity with
the legacy page. See `docs/window-ui/DESIGN.md` v1.56 and `docs/window-ui/TC.md` v2.13.

## Playback UI cleanup (2026-12-16)

From a Playback-screen review the user asked for, then "implement all" (window-ui SRS FR-7.9,
event-timeline SRS FR-17). Non-obvious points:
- **`#timestamp_date`/`#timestamp_time` are hidden, not removed.** `videoControl.ts`'s STOPPED branch
  reads them to resume from the last position; the visible `#timestamp_readout` is text, because native
  time inputs render in the browser's locale ("오후 12시00분32.736초"). Selected Time's own time inputs
  are still native and still locale-rendered.
- **Go Live stops first and switches on STOPPED**, so the Playback-only STOPPED reset still sees
  `playType` PLAYBACK.
- **I Frame Only (fixed later the same day)**: `#iframe` used to share FR-6.4's FrameDrop handler, and the
  player's `iframe` attribute turned itself ON on any change (rtsp-over-websocket REQ-PLY-148 fixed that).
  `#iframe` now has `onchangeiframe()`, which restarts a running session through `runAfterStop()` because
  `iframe` is an RTSP URL parameter. The markup's `checked="false"` renders it CHECKED, so
  `playerEvents.ts` sets `checked` from the player at setup.
- **Mock data quirk for tests**: the calendar's recording day is not the day the timeline fixture
  covers (the fixture is anchored to server start time), so a playhead test must use a preset (1D)
  window, not the Calendar day's.

## Playback: per-frame timestamp work and superseded search replies (2026-12-16)

From a Playback screen efficiency review the user asked for, then asked to implement (SRS FR-7.7
v2.94 / FR-7.8.7, `docs/window-ui/DESIGN.md` v2.17):

- **`timestamp` fires per decoded frame, not per paint** — the stats overlay showed 20 to 230+ fps.
  `ontimestamp()` now only queues the newest value; `requestAnimationFrame` applies it once per paint.
  **The trap:** STOPPED (`videoControl.ts`) reads `#timestamp_date`/`#timestamp_time` to reset
  Playback's `startTime`, then removes them. With a frame still queued, it would read a stale position
  and the rAF would then re-create the readout it just removed, and PAUSED's cleared marker would be
  redrawn. Both branches call `flushPendingTimestampReadout()` first. Any future code that reads or
  clears the readout/marker must do the same.
- **Replies to superseded searches used to win.** Nothing checked whether a reply was still wanted:
  a slow Overlapped Id reply from an earlier day click overwrote `currentOverlappedIds` and fired a
  second `getTimeline()`. Generation counters now drop them. Requests are deliberately not aborted:
  `SunapiManager` has no `AbortSignal`, and cancelling mid-digest-handshake could make the
  shared-auth-counter race (see the FR-7.8.4/FR-7.8.5 entries) worse rather than better.

## Playback cleanup step 2: time text, speed direction, bestshot filter (2026-12-16)

Step 2 of the same Playback review (SRS v2.95, DESIGN v2.18, event-timeline SRS FR-17.5):

- **Chrome formats `<input type="time">` by browser locale, not the page's `lang`.** A Korean UI showed
  Selected Time as "오후 19시34분38초" — a 12-hour prefix on 24-hour digits — next to 24-hour labels
  everywhere else. There's no attribute that fixes that, so the two time fields are plain text with
  `normalizeTimeText()` (accepts `H:m`/`HH:mm`/`HH:mm:ss`, reverts otherwise). Keep `.value` as
  `HH:mm:ss`: `playback.ts` concatenates it straight into the player's `startTime`/`endTime`.
- **`+0.0x`/`-0.0x` were the same option.** `Number('-0.0') === 0` and the player's
  `resolvePlaySpeedEntry()` switch uses `===`, so both mapped to the 0x entry (no movement). Dropped
  when `#speed` became magnitude-only; `#speed_direction` carries the sign.
- **BestshotFilter is a display filter, not a search filter.** The review first proposed putting it by
  the timeline's Rule select; it sets the player's `bestshotfilter` attribute, so it went next to Show
  AI Bestshot instead.

## Playback times: device wall clock, and three bugs that hid each other (2026-12-23)

Found on a real camera (TNM-C2712TDR, KST, `POSIXTimeZone=STWT-9`) while checking the timeline
against the approved design: the day's timeline ran 09:00–08:59 and list entries disagreed with the
Selected Time they set. Three bugs, each masking the others:

- The Calendar search formatted the device's local digits with a `Z` suffix. It still found the
  right recordings only because `@melchi45/rtsp-over-websocket`'s `buildTimelineUri` strips `T`/`Z`
  from `FromDate`/`ToDate` when `deviceType === "camera"`; the camera reads digits as local time and
  answers with zone-less local strings. A curl query with a real `Z` IS taken as UTC by the camera
  (333 results for `T00:00:00Z ~ T23:59:59Z` vs 807 for the local day). So "fixing" the search to real
  UTC + `Z` breaks it for cameras -- the first attempt here did exactly that.
- `new Date(strSearchStartTime)` parsed that `Z` string as UTC, shifting the timeline extent.
- `formatTick`'s `#use_gmt` test was inverted, and items were parsed in the browser's zone.

All conversions now live in `src/shared-v2/modules/playbackTimeZone.ts` (FR-7.10). Zone-less device
strings are always read in the device offset; tests that care run the browser in UTC (TC-103), since
the dev machine is itself in KST and would hide the bug.

Same session, FR-7.6: a timeline double-click only ever seeked, and only while PLAYING. A session
opened with an end time (every item click sets one) ignores a seek outside that range, so the
double-click "did nothing". It now plays in every state: seek only for an open-ended session,
otherwise stop + play (`restartPlayback()`).

Event list horizontal scrollbar: `.event-timeline-list-item` is a `<button>` with `width: 100%`; the
padding (content-box) and the page's 1px button margin overflowed the list. `box-sizing:
border-box` alone left 2px -- the margin was found only by measuring in TC-105.

## Playback times: nine hours off after a quick click (2026-12-30)

TC-103 failed about once in 25-60 runs: the list said `10:00:00`, the Selected Time it set `19:00:00`.
Not a slow test. The client is attached after `attributes.cgi`, so the calendar can be used, while the
camera's `date` answer, which sets `#use_gmt`/`#timezone`, comes several requests later. A day clicked in
between was parsed at the browser's offset and formatted, on click, at the camera's.

It also failed on the commit before `attachSunapiClient()`, so that change did not cause it. On a KST PC
with a KST camera both offsets are equal and nothing shows. Searches now wait in `whenDeviceZoneKnown()`
(FR-7.10 (6)); TC-132 holds the `date` answer back, so that it fails every time without the fix.

## Connect in Playback with no time: Play stayed disabled (2026-12-30)

ROADMAP M11, #138. Connect requests Play from `noteSunapiInitSucceeded()`, after the SUNAPI chain has enabled Play but before it counts as
settled. So `play()` disabled Play to wait, and the player then refused with 0x0411 without any `statechange`. Play pressed by hand during the
chain did not get stuck, because the chain enables Play after it. A refused `play()` never fires an event: whoever disables Play has to undo it.
