# Audio, SIP, thermal, motion, fisheye, events, stream state

Part of the project memory; the index is [`MEMORY.md`](../../MEMORY.md).

## `#talk` restyled + finally wired to `talk()` — `isplay` is a getter-only accessor, and disabled-button color needs explicit CSS unlike hidden radio/checkbox inputs

Landed in `src/shared/window.ts` first, then `src/shared-v2/audio.ts` right after (same session, both
now wire `#talk`/`#unmute`/`#mute` identically — see `docs/window-ui/SRS.md` FR-8.6 v2.52/DESIGN.md
v1.74 for the `src/shared-v2/` side's own detail). Requested directly by the user: restyle `#talk`
("Talk") and `#unmute`/`#mute` ("Audio Control") to
match the existing `#sunapi_toggle` (Off\|On) / `#play_type_toggle` (Live\|Playback) segmented-pill
look, via `mountSwitch()` — `#talk` as a checkbox target (`#talk_toggle`), `#unmute`/`#mute` as a
button-group target (`#mute_toggle`, `data-value="unmuted"`/`"muted"` added to the existing buttons).
Both are non-destructive per `mountSwitch()`'s own design — the real `<input id="talk">`/
`<button id="unmute">`/`<button id="mute">` stay exactly where they were, same ids, same existing
click/change listeners untouched.

**Real bug found while wiring this**: `#talk` had never actually been connected to anything in
`window.ts` — only its `.disabled` state was ever toggled (four call sites, tied to play/mute state),
never its value. Checking or unchecking it visibly changed nothing. Root cause was simply that no
`change` listener was ever added for it (unlike `use_gmt`/`timezone`/every other real input in this
file). `@melchi45/rtsp-over-websocket`'s player object has a `talk(flag: boolean): void` **method**
(not a gettable/settable property the way `GMT`/`startTime` are) that sends an `'audioOut'` control
command — new `changetalk()` calls it, gated on `isplay` the same way the pre-existing `mute()`/
`unmute()` already are.

**Verifying this without a real device — `isplay` has no public setter.** A first attempt at a
Playwright smoke test tried `player.isplay = true` to simulate an active stream (so `changetalk()`'s
guard wouldn't block the call) — this silently no-op'd with zero error, and `changetalk()`'s own
`talk()` call never fired. `isplay` turned out to be a getter-only accessor on the player class;
assigning to a getter-only property is a silent no-op in non-strict code (Playwright's `page.evaluate`
callback isn't a module, so it isn't automatically strict-mode) rather than a thrown `TypeError` —
easy to miss since nothing errors and the assignment *looks* like it should have worked. Fixed the
test with `Object.defineProperty(player, 'isplay', { value: true, configurable: true })`, which
overrides the accessor outright; confirmed `changetalk()` then correctly calls `talk(true)`/
`talk(false)` on toggle. Worth remembering for any future test/debug script against this player
class: prefer `Object.defineProperty` over a plain assignment for any of its several getter-only
properties, and don't trust a silently-succeeding assignment as proof a property is actually
writable.

**CSS gap found while adding the two new switches**: `docs/switch-component/`'s FR-12 (disabled
styling) only ever covered the radio-group target (`#sunapi_toggle`'s own On/Off is a checkbox, but
the *disabled* HTTP/HTTPS toggle that FR-12 was originally written for is a radio-group) — the
checkbox and button-group targets had no disabled CSS at all. For a checkbox target this is a real
visual gap (the checkbox itself is `display: none` in segmented mode, so a native `:disabled` state
has no visual path without CSS naming it explicitly — `#talk_toggle` would otherwise look identically
clickable whether actually disabled or not). For the button-group target it's more subtle: a
`<button>` *is* the visible element (no hidden-input-plus-label indirection), so it does get some
native browser dimming when `disabled` — but not enough to visibly counteract this component's own
custom `background`/`color`, which still showed through mostly unchanged without an explicit
`:disabled` rule. Added both (`docs/switch-component/DESIGN.md` v1.1) — same `--button-disable-color`/
`--button-disable-font-color` look as the existing radio rule, graying only the option that does
*not* reflect the current state.

## Mute/Unmute (`audioIn`) never touches RTSP; Talk (`audioOut`) fully reconnects — `open(null, audioOutStatus)` does close()+startStreaming()

Reported directly by the user with a real device RTSP log (TEARDOWN of the old `Session`, then a
brand-new `OPTIONS`(`CSeq: 1`)/`DESCRIBE`/`SETUP`×3/`PLAY` with a new `Session` id) after clicking
Mute/Unmute — asked to confirm against `@melchi45/rtsp-over-websocket` source whether that library
reconnects RTSP for a plain mute/unmute.

**It doesn't.** `RTSPOverWebSocket.ts`'s `mute()`/`unmute()` set `cmd: 'audioIn'` and call
`player.control(info)` → `StreamPlayer.ts`'s `controlAudioIn()` → `MediaRouter.ts`'s
`sendCommandData('audioIn', ...)` → `controlAudioPlayer()`, which only flips a local `mute` flag and,
for `type === 'canvas'` players, creates/destroys the local `AudioPlayerAAC`/`AudioPlayerGxx` decoder
instance (`createAudioPlayer()`/`deleteAudioPlayer()`) — no `RtspClient`/network call anywhere in this
chain. The incoming audio RTP track (`trackID=a`, `a=recvonly`) is already part of the very first
`SETUP` regardless of mute state, so muting is purely a local playback toggle.

**`talk()` (`cmd: 'audioOut'`) is the one that reconnects.** `controlAudioOut()` calls
`this.open(null, audioOutStatus)`; `open()`'s `info === null` branch (`StreamPlayer.ts` ~L433-440)
unconditionally does `this.close(null, callback)`, and once the RTSP state reaches
`'Teardown'`/`'Options'`, the callback fires `this.startStreaming()` — a full new session from
scratch. This exactly matches the pasted log's shape (new `Session` id, `CSeq` reset to 1). The
likely reason: the initial `SETUP`/SDP only ever negotiates the audio track as `recvonly` — turning on
2-way Talk needs the session renegotiated with a send-capable track, so the library just tears down
and reopens rather than trying to add a track mid-session.

**Practical upshot for this codebase**: `src/shared-v2/`'s `#talk`'s `disabled` state must never be
coupled to mute/unmute status (a real bug found and fixed here, `docs/window-ui/SRS.md` FR-8.6
v2.53) — they're unrelated operations with very different network cost. Talk's own reconnect when
turned on during Live playback is expected/correct; a reconnect from Mute/Unmute would not be.

**Playwright gotcha found while verifying the v2.53 fix**: a first check (`page.goto(...,
{waitUntil: 'load'})` then an immediate `page.evaluate()`) showed the Mute/Unmute switch still
defaulting to "Unmute" active even after adding `muteSwitch.setValue('muted')` right after mounting
in `setupAudio()`. Not a bug in the fix — `'load'` only waits for the initial HTML/resources; the
module script that actually calls `setupAudio()` hadn't run yet by the time `evaluate()` read the
DOM. Switching to `waitUntil: 'networkidle'` (plus a short extra wait) showed the correct "Mute"
active state. Worth remembering generally for this app: don't trust a `page.evaluate()` read
immediately after `waitUntil: 'load'` as proof that page-init JS (as opposed to just HTML) hasn't
run yet — `waitForSelector` on a static element doesn't prove it either, since the element exists in
markup before any script executes.

## `#talk_toggle`'s mic icon: "icon on a 2-option pill" isn't the same as "one icon that changes color" — new `'icon-toggle'` switch variant

Requested directly by the user, `src/shared-v2/` only: replace `#talk_toggle`'s "Off"/"On" text with
a microphone icon. First attempt stayed inside the existing `mountSwitch()` `'segmented'` variant and
added an `icon: 'mic'` option (new `SwitchOptionConfig.icon` field, `docs/switch-component/SRS.md`
FR-13) to *both* options — technically what was asked ("mic icon instead of text"), but visually
wrong: a segmented switch always renders **both** options' content side by side, so this produced two
mic glyphs next to each other, reading as "two microphones." The user corrected it live: they wanted
**one** icon whose *color* changes (gray Off, blue On), not two icons where the pill background
happens to move. That's a structurally different DOM shape — a segmented/slider/button-group switch
is fundamentally "N options' content, one of which is highlighted"; what was actually wanted is "one
element, recolored by state" — no existing variant did that, so it became a new one, `'icon-toggle'`
(FR-14): `mountCheckbox()` gained a third branch that creates exactly one `<label>` (from
`options[1]`, the checked-state option), and a plain `:checked ~` CSS rule recolors it, no JS-side
re-rendering needed on toggle. Also added a circular hover background, since a lone icon (unlike two
labeled pill segments) gives no other visual hint that it's clickable.

**How to apply**: "render X instead of the label" and "the whole control should look like X" are not
the same request — the former can usually reuse however many DOM elements the current variant already
produces, the latter may need a genuinely different element count/structure. When a visual request
names a *count* ("one icon," "a single X") as well as content, that count is often the harder
constraint to satisfy and worth checking against the target component's existing structural
assumptions before implementing, not just swapping the content itself.

## SIP call support (FR-8.7) silently never activated on the native-TLS-proxy path

Reported directly by the user against a real SIP-capable device (self-signed cert, "Bypass
Untrusted Certificate (Native Host)" checked): "`/stw-cgi/network.cgi?msubmenu=sipcall&action=check`
처리가 안되고 있습니다" — the endpoint never seemed to be hit. Root cause traced into
`@melchi45/rtsp-over-websocket`'s `SunapiManager`: `detectSipSupport()` (private) was only ever
called from `init()`'s own internal `attributes.cgi` success handler, but `init()` is never called
at all on this repo's native-TLS-proxy branch (`device.ts`'s `initSunapiManager()` — see
FR-4.8/`docs/native-https-proxy/`) — `NativeSunapiClient.initDevice()` (`src/shared/scripts/
nativeSunapiClient.ts`) replicates `init()`'s device-normalization and first `attributes.cgi` GET by
hand instead, precisely because `init()` unconditionally builds its own internal XHR-based
`SunapiClient` and can't be redirected through the native-messaging proxy. That file's own doc
comment already flagged the duplication; it just didn't (couldn't, since the method was private)
also replicate the SIP-detection call. Result: `_supportSIP` stayed permanently `false` on this
path, `startSipCallPolling()` never started, and `action=check` was never sent — with zero error
output anywhere, since nothing ever attempted the request. Live-confirmed via the console log: the
real device's `attributes.cgi` XML correctly reported `Network/Support/SIP` as `True`, but the
logged SUNAPI request sequence went `attributes.cgi` → `getclientip`/`deviceinfo`/`videosource`/…
with no `sipcall` request ever appearing.

A first fix attempt (also landed, and worth keeping on its own merits) changed
`startSipCallPolling()`'s poll-failure `.catch()` from the gated `this.debugLog.debug(...)` — silent
unless a consumer opts into `debug: { network: true, level: 'debug' }`, which nothing in this repo
does — to an unconditional `console.error('[SunapiManager] sipcall status poll failed', error)`,
matching that codebase's own convention (`AttributeService.ts`'s raw `console.error` calls) of
always surfacing real request failures regardless of debug config. This did **not** fix the actual
report: re-testing produced no console error either, which was the tell that the poll was never
starting in the first place, not failing silently.

Actual fix: made `SunapiManager.detectSipSupport()` public (`@melchi45/rtsp-over-websocket`, see
that repo's own `docs/player/02-network.md`/`MEMORY.md`) and added an explicit
`state.getSunapiManager().detectSipSupport(attributes)` call in `initSunapiManager()`
(`src/shared-v2/modules/device.ts`), right before the existing `applySipSupport(...)` read —
using the exact same already-resolved `attributes` value on both branches. Harmless idempotent
re-run of what `init()` already did internally on the plain (non-proxy) path; the only way
`detectSipSupport()` ever runs at all on the native-proxy path.

**How to apply**: any future SUNAPI capability/state that only gets derived inside `SunapiManager
.init()`'s own `attributes.cgi` handler needs a second thought for the native-TLS-proxy consumer,
which bypasses `init()` entirely via `attach()` + `NativeSunapiClient.initDevice()` — either the
derivation method needs to be public so `device.ts` can re-run it explicitly (this fix's shape), or
`nativeSunapiClient.ts`'s own duplication of `init()`'s logic needs to grow to cover it too. And
more generally: when a report says a SUNAPI feature "just doesn't seem to work" with literally no
error anywhere (not even after wiring up proper `console.error`), suspect the request is never being
sent at all rather than failing silently — check whether the code path that would trigger it
actually runs on whichever connection method (`init()` vs. native-proxy `attach()`) the user is
really using; this repo's two connection paths have diverged in non-obvious ways before.

## Temperature context-menu group (FR-8.8) — this repo's whole job is one capability flag

Added 2026-09-15, requested directly by the user: a "Temperature" context-menu group in the player
(`<rtsp-over-websocket>`) showing red/blue Min/Max box-temperature dots from ONVIF Radiometry
events. The entire feature — parsing, overlay rendering, the context-menu group/toggle — lives in
`@melchi45/rtsp-over-websocket` (see that repo's own `docs/player/10-onvif-metadata-overlay.md`
REQ-PLY-119/120 and `MEMORY.md`); this repo's *only* responsibility is reading `attributes.cgi`'s
per-channel `Eventsource/Support/BoxTemperatureDetection` flag for the connected channel and setting
it onto the player's new `temperatureDetection` property (`device.ts`'s `initSunapiManager()`,
mirroring the pre-existing `player.android = ...IsAndroid` line).

Finding the exact XML path was the actual blocker, not the code: the user's initial spec only
quoted the bare `<attribute name="BoxTemperatureDetection".../>` alongside a `<channel number="0">`
wrapper, with no enclosing `<group>`/`<category>` — insufficient to write a correct
`XmlParser.parseAttributeSectionByChannel()` call (guessing wrong here would have silently just
never shown the Temperature group, the same class of bug FR-8.7's SIP JSON-candidate-key guess
already risks). Confirmed live via a real TNM-C2712TDR thermal camera's full `attributes.cgi`
response (the user pasted it after fetching it themselves in a plain browser tab): it's
`<group name="Eventsource"><category name="Support"><channel number="N"><attribute
name="BoxTemperatureDetection" type="bool" .../>` — sibling to plenty of other per-channel
Eventsource/Support flags (`FaceDetection`, `TamperingDetection`, `EarlyFireDetection`, etc.), a
group name with no obvious reason to guess correctly ahead of time (not `Recording`, not
`VideoAnalytics`, not a dedicated `Radiometry`/`Thermal` group).

**This session could not fetch attributes.cgi from the real device itself, even when handed the
camera's IP and admin credentials directly** — a real limitation worth remembering: this
environment (a cloud/sandboxed agent session, not a plain WSL bash on the user's own PC) has *zero*
network path to the user's LAN, confirmed by a raw `curl --digest`, a bare `/dev/tcp` connect, and
even `ping` all timing out identically against the camera's IP. This is a different, more total
constraint than `CLAUDE.md`'s existing "WSL2 can't reach real UDP-broadcast devices" note (which is
about broadcast specifically, on the user's own WSL2, which *can* still reach a unicast IP) — worth
distinguishing if this comes up again: a normal interactive WSL session on the user's machine might
still be able to reach a LAN device directly, this kind of session cannot, period.

**How to apply**: (1) when a spec names an `attributes.cgi` attribute without its full
group/category path, ask for either the full XML context or a pointer to where the user can look it
up (their own browser hitting the device URL directly, or the app's own Debug Information panel,
which already logs the full `attributes.cgi` payload via `changedebug('onattributes: ...')`) — don't
guess a plausible-sounding group name for a per-channel capability flag; (2) if a task seems to call
for fetching something from the user's own network/device directly, don't assume it's possible just
because credentials are offered — verify connectivity first (a cheap `curl`/`/dev/tcp` probe) before
promising to check it "directly," and say so plainly if it fails, rather than retrying blindly.

**Follow-up, 2026-09-15 (entirely inside `@melchi45/rtsp-over-websocket`, no change on this repo's
side):** the user reported live that a device with multiple Radiometry detection areas only ever
showed one area's Min/Max dots at a time — each `ItemID` arrives in its own separate metadata
message, and the player's original cache/renderer assumed exactly one reading existed. Fixed by
accumulating readings per `ItemID` instead of replacing a single cached value, plus an `AreaName`
(falling back to `ItemID`) label per area. See that repo's own `docs/player/10-onvif-metadata-overlay.md`
and `MEMORY.md` for the full writeup — `device.ts`'s `player.temperatureDetection` wiring above is
unaffected, this was purely a rendering/accumulation bug in the vendored player.

**Build gotcha found while shipping that follow-up**: `external-lib/rtsp-over-websocket/
rtsp-over-websocket.esm.js` (the vendored player bundle) turns out to belong to the exact same
"`build:shared-v2` alone does NOT refresh this" category as `css/switch.css` et al. (see that
dedicated MEMORY.md entry above) — `scripts/build.js`'s `buildSharedV2()` overwrite loop only
touches `window.html`/`window.js`/`window.js.map`/`scripts/socket.js`/`css/calendar.css`/
`css/event-timeline.css`/`css/split-layout.css`; `external-lib/` is copied only by the full assemble
(`copySharedWebAssets()`, called from `build:no-shared-v2`/`npm run build`), on the (previously
correct, now stale) assumption in that function's own comment that it's "identical between
src/shared/ and src/shared-v2/ already... so nothing needs re-copying there" — true for the file's
*origin* (both trees load the same vendored bundle) but not for how often its *content* changes: a
`@melchi45/rtsp-over-websocket` source edit + `npm run build:player` regenerates it on every
iteration, unlike the genuinely-static assets that comment was written for.

Hit for real while iterating on the multi-area/dot-size Temperature fixes: after the very first
round (multi-area accumulation) a `build:no-shared-v2` had incidentally already run for an unrelated
reason (the `legacy-globals-bridge.js` `XmlParser` change earlier the same session), so
`build:player` + `build:shared-v2` alone *appeared* to be sufficient and got verified as such — a
false confirmation, since the full assemble from that unrelated change was doing the actual work.
The very next round (dot/label size + per-dot labels) had no such incidental full build, so
`build:player` + `build:shared-v2` silently shipped **zero** of the new player code to
`dist/chrome-extension/`/`dist/nodejs/examples/public/` — caught only by explicitly `grep`-checking
the shipped `external-lib/` file for new symbol names after the "successful" build, not by any error
or warning.

**How to apply**: any change to `@melchi45/rtsp-over-websocket`'s source needs, in order: (1)
`npm run build:player` in that repo, (2) `npm run build:no-shared-v2` in this repo (refreshes
`external-lib/` from the now-updated `node_modules/@melchi45/rtsp-over-websocket` symlink — plus, as
a side effect, temporarily puts the *legacy* `src/shared/` build in `window.js`), (3) `npm run
build:shared-v2` again (restores the `src/shared-v2/` build on top). Verify by `grep`ing the shipped
`dist/chrome-extension/external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js` for a symbol
unique to the change — don't trust "the build command exited 0" alone, since this exact gap produces
no error, just silently stale output.

## Temperature Difference (FR-8.9) — same "this repo just feeds capability + one fetch" shape as FR-8.8

Added 2026-09-15, requested directly by the user right after Temperature/Coordinate (FR-8.8): a
"Difference" row in the same context-menu group, showing a persistent banner per currently-active
Temperature Difference rule. Same architecture as Coordinate — the actual UI lives entirely in
`@melchi45/rtsp-over-websocket` (`docs/player/10-onvif-metadata-overlay.md` REQ-PLY-122/123 there);
`device.ts` only detects the capability (`attributes.cgi`'s `Eventsource/Support/TemperatureDifference`
— confirmed the *same* group/category as `BoxTemperatureDetection`, so
`detectTemperatureDetectionSupport()`'s XML/JSON dual-shape logic was refactored into a shared
`detectEventsourceSupportFlag(attributes, attributeName, channelIndex)` rather than duplicated) and,
new for this feature, also fetches a one-shot rule catalog (`SunapiManager
.getTemperatureDifferenceRules(channelIndex)`) since a live Temperature Difference event carries no
`ThresholdTemperature` of its own — only `RuleName`+`State`.

**Endpoint confusion, worth remembering**: asked the user for `eventsources.cgi?
msubmenu=temperaturedifference`'s actual response (same reasoning as `BoxTemperatureDetection`'s own
group/category ambiguity earlier — don't guess a per-channel REST shape). The user's first reply
pasted `msubmenu=boxtemperaturedetection`/`boxtemperaturedetectionoptions` instead — genuinely
similar-looking data (`AreaName`/`ThresholdTemperature` per ROI) that looked like it might cover the
new feature too, and the user explicitly asked whether it could be reused by matching ROI/rule
identifiers. It could not: the live ONVIF event's `RuleName` ("test2") is a free-form name from a
different identifier space than ROI `AreaName` ("A"/"B") — confirmed only once the user fetched the
actual `temperaturedifference` endpoint and it returned its own independent `Rule` list unrelated to
ROI names, and confirmed further by `attributes.cgi`'s own independent `MaxBoxTemperatureDetectionArea`/
`MaxTemperatureDifferenceRule` limits (two separate rule systems, not one feature with two views).

**Also confirmed this session**: `eventsources.cgi`'s `Channel=` query param is 0-based, the same
index `BoxTemperatureDetection` already uses (not the 1-based UI channel number) — asked explicitly
rather than assumed, since guessing wrong here would have silently returned an empty/wrong-channel
rule list with no error.

**Multi-session note**: this feature was implemented in this session while a *separate*, concurrent
session was simultaneously building "Early Fire Detection" (a related but distinct
`Eventsource/Support`-gated capability) in the very same shared files (`device.ts`,
`RTSPOverWebSocket.ts`, `SunapiManager.ts`, `OnvifOverlay.ts` in the companion repo). Both sessions'
changes landed compatibly in the end (the Early Fire Detection session's own code reuses this
session's `detectEventsourceSupportFlag()` refactor correctly), but a build attempt mid-way hit a
real, if transient, `tsc` error (`applyOnvifEventMenuStructure` referenced before the other session
had finished defining it) — resolved by simply waiting ~90s and retrying, not by touching the other
session's in-progress code. See `@melchi45/rtsp-over-websocket`'s own `MEMORY.md` for the endpoint
confusion writeup from that repo's side.

**How to apply**: (1) when two similarly-named SUNAPI features/endpoints exist, don't assume one's
already-known response shape covers the other just because field names overlap
(`ThresholdTemperature`, `AreaName`-vs-`RuleName`) — confirm the actual endpoint's real response
first. (2) If a build fails on a symbol that looks like it should obviously exist (e.g. a method
referenced but not yet defined) and nothing in *this* session's own diff explains it, check whether
another concurrent session is mid-edit on the same shared file before trying to "fix" it yourself —
briefly waiting and retrying is usually correct; guessing at someone else's in-progress design is not.

## Early Fire Detection (FR-8.10) — same capability-flag shape as FR-8.8/8.9, but network work is toggle-gated, not eager

Added 2026-09-15, requested directly by the user (the spec named `SunapiManager.ts` as the starting
point). Same `detectEventsourceSupportFlag()` reuse as FR-8.9 — `Eventsource/Support/EarlyFireDetection`
is confirmed the same group/category as `BoxTemperatureDetection`/`TemperatureDifference` (a
concurrent session working FR-8.9 in this exact window independently confirmed the same three
attributes are siblings under one real device's `attributes.cgi`, see that section's own note below).
Real architectural difference from FR-8.8/8.9 though: Coordinate/Difference fetch their rule data
*eagerly*, the moment the capability is detected, regardless of whether the row's own toggle is ever
switched on (the toggle only hides/shows already-flowing data). Early Fire Detection's own SUNAPI REST
calls (`getEarlyFireDetectionConfig()`/`getEarlyFireDetectionOptions()`, plus the 1s `action=check`
poll) instead only start once the player's "Early Fire Detection" Show/Hide toggle is actually turned
on, per the user's explicit spec ("Show인 경우... 요청하여 파싱") — so this repo needed a new event-driven
module (`earlyFireDetection.ts`) rather than a plain one-shot fetch inline in `initSunapiManager()`'s
promise chain the way FR-8.9's `getTemperatureDifferenceRules()` call is.

**Two `eventsources.cgi` view endpoints requested without `Channel=`**: unlike FR-8.9's
`getTemperatureDifferenceRules(channel)` (which appends `&Channel=<N>`), the user's own exact URLs for
`earlyfiredetection`/`earlyfiredetectionoptions` (`action=view`) omit the query param entirely — kept
literal rather than "corrected" to match FR-8.9's shape, since the two endpoints may simply behave
differently (return every channel vs. one). The companion repo's `SunapiManager` picks the connected
channel's entry out of the full response array client-side instead of assuming `[0]`.

**Multi-session note** (see FR-8.9's own section above for the fuller writeup from that side): this
feature was built in parallel with a separate concurrent session's Temperature Difference (FR-8.9)
work, touching the same shared files (`device.ts` here; `SunapiManager.ts`/`RTSPOverWebSocket.ts`/
`OnvifOverlay.ts` in `@melchi45/rtsp-over-websocket`). Landed compatibly — this session's own
`earlyFireDetection` capability wiring in `device.ts` sits right alongside FR-8.9's
`temperatureDifference` block without conflict, and both sessions' companion-repo changes type-check
and build together cleanly (`npm run build:player` → `build:no-shared-v2` → `build:shared-v2`, all
clean; both `dist/` targets' `window.js` and vendored `external-lib/.../rtsp-over-websocket.esm.js`
confirmed via `grep` to carry both features' new symbols). See `@melchi45/rtsp-over-websocket`'s own
`MEMORY.md` for the full technical writeup (coordinate-space assumption, box-vs-polygon rendering
choice, why the poll lives in `SunapiManager` rather than `RTSPOverWebSocket`).

**Follow-up, same day**: the user reported that `stop()` needed to also reset the "Smoke"/"Early Fire
Detection" switches themselves back to Off (not just hide their overlay) — fixed entirely inside
`@melchi45/rtsp-over-websocket`'s `RTSPOverWebSocket.stop()` (no `wisenet-camera-discovery`-side
change needed), which now also calls the switches' `setValue(false)` and, for Early Fire Detection
specifically, hides its own overlay flag, clears the cached rule/reading data, and dispatches
`earlyfiredetectionshow` so `earlyFireDetection.ts`'s poll actually stops. See that repo's own
`MEMORY.md`/`docs/SRS.md` REQ-PLY-125 for the full writeup. Verified with the same
`build:player` → `build:no-shared-v2` → `build:shared-v2` sequence, all clean.

**Second follow-up, same day — `stop()` alone wasn't enough**: the user reported the `action=check`
poll *still* firing after playback stopped. Real cause: the poll runs on this page's own
`state.getSunapiManager()` instance, whose lifecycle is the *SUNAPI connection*, not the RTSP stream
`player.stop()` covers — turning `#use_sunapi_client_checkbox` off, or reconnecting via
`changehostname`/`changeport`/`changehttptype`/`changechannel`/the checkbox's own On branch, never
calls `player.stop()` at all, so a poll started for a previous connection just kept running.
`@melchi45/rtsp-over-websocket` extracted the reset logic into a public `stopEarlyFireDetection()`
method (REQ-PLY-126); `device.ts` now calls it directly from `on_change_use_sunapi_client()`'s Off
branch and from `initSunapiManager()` itself (the one place every reconnect path funnels through, so
a single call there covers all of them rather than needing one per trigger). **How to apply**: when a
poll is driven by a UI toggle but the poll's own resource (here: a SUNAPI connection) has a different
lifecycle than the toggle's host element (here: the RTSP player), tie the stop condition to every real
teardown/reconnect point of the *resource's* lifecycle, not just the host element's most obvious
"stop" method.

## Box Temperature Detection ROI overlay (FR-8.11) — first capability flag in this family that isn't a plain `attributes.cgi` read

Added 2026-09-15, requested directly by the user with a real device capture as proof (also the "Onvif
Event" menu consolidation, REQ-PLY-135, on the `@melchi45/rtsp-over-websocket` side). This repo's own
change is small: inside the existing `if (player.temperatureDetection)` block (FR-8.8), a new eager
`state.getSunapiManager().getBoxTemperatureDetectionConfig(connectedChannelIndex)` call sets
`player.temperatureRoiEnable`/`player.temperatureRois`.

**What's actually new, worth flagging for the next similar feature**: every prior FR-8.x capability
flag (FR-8.8/8.9/8.10) reads `attributes.cgi` — already fetched once per reconnect, synchronous from
this function's own perspective. `Enable` here is the first one that ISN'T — it only exists in
`eventsources.cgi`'s own runtime `action=view` response, requiring a real second fetch. It also gates
*three* rows jointly (Coordinate/Difference/the new Temperature row) rather than just its own row —
confirmed by direct question to the user rather than assumed, since "disable the Temperature group"
was genuinely ambiguous between "just the new row" and "everything in the group."

**Verified**: full 3-step sequence per this file's own `external-lib/` gotcha entry above —
`npm run build:player` (rtsp-over-websocket) → `npm run build:no-shared-v2` → `npm run build:shared-v2`,
all clean. `grep` confirmed `getBoxTemperatureDetectionConfig`/`temperatureRoiEnable` (survive
minification as class method/property names) and the literal topic string
`RuleEngine/Radiometry/TemperatureAlarm`/`boxtemperaturedetection` (survive as string constants) in
both `dist/chrome-extension/` and `dist/nodejs/examples/public/`'s vendored
`external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js` — the internal parser function name
itself (`parseOnvifTemperatureAlarmEvents`) does NOT survive minification (a local, non-exported-class
symbol), which is expected and not itself a sign of anything missing; don't rely on grepping for those
kinds of names to verify a shipped build. See `@melchi45/rtsp-over-websocket`'s own `MEMORY.md` for the
full technical writeup (the new SUNAPI endpoint's real JSON shape, `PolygonCoordinates` vs
`Coordinates`, the three-state red/green/neutral-gray color design).

## Motion Detection (FR-8.12) — a follow-up message reversed REQ-PLY-131's own "no capability gate" answer, and the build verification hit the native-host lock gotcha mid-session

Added 2026-09-15, requested directly by the user in a message separate from the one that shipped
REQ-PLY-131 (the "Motion Detection" row's original version) earlier the same day. Two things worth
recording:

**A confirmed design answer got reversed by a later message, not contradicted by a bug.**
REQ-PLY-131's own `AskUserQuestion` round explicitly asked whether the row should apply to every
channel always or be capability-gated, and the user picked "always" at the time. The follow-up message
gave a real `attributes.cgi` capture (`<attribute name="VA.MotionDetection" type="bool" value="True"
.../>`) and asked for the row to be gated on it after all — this is a legitimate revision, not a
contradiction to flag or push back on; `device.ts`'s new `detectMotionDetectionSupport()` just reuses
the same `detectEventsourceSupportFlag()` helper every other FR-8.x capability check already shares,
against `Eventsource/Support/VA.MotionDetection`.

**Cross-repo REQ ID hygiene mattered here too** (see `@melchi45/rtsp-over-websocket`'s own `MEMORY.md`
for the fuller story): a concurrent session was active in that repo shipping FR-8.11's own
REQ-PLY-134/135 work while this follow-up was being written, so confirming the actual next-free
`REQ-PLY-*`/`FR-8.*` numbers (via `grep` immediately before writing, not from memory of what was true
earlier in the conversation) was necessary — this became REQ-PLY-136/FR-8.12, not the
REQ-PLY-132/FR-8.9-shaped guess an out-of-date mental model would have produced.

**Verified, with a real gap**: `npm run build:player` (rtsp-over-websocket, `tsc -b` + `vitest run`
clean) → `npm run build:shared-v2` → `npm run build:extension`, both type-check clean. Could NOT
complete this file's own documented mandatory 3-step sequence's `npm run build:no-shared-v2` step —
its `rm -rf dist/chrome-extension` failed repeatedly with `Permission denied` on
`dist/chrome-extension/native-host` (`CLAUDE.md`'s own "Environment gotchas" entry: something on the
Windows side, almost always Edge/Chrome with the extension loaded, was holding that folder open at the
time), so the vendored `external-lib/rtsp-over-websocket.esm.js` copy inside `dist/` was never
confirmed to actually carry `getMotionDetectionConfig`/`motionDetection`/`motionDetectionRois` this
session. **How to apply**: don't treat `build:shared-v2`/`build:extension` alone as equivalent to the
full 3-step sequence's own verification value — they confirm this repo's TypeScript compiles against
whatever `@melchi45/rtsp-over-websocket` build already happens to be sitting in `node_modules`
(symlinked to the sibling repo via `file:../rtsp-over-websocket`), not that the *newest* player build
actually made it into `dist/`'s shipped, vendored copy; a full `npm run build:no-shared-v2` (or
`npm run build`) is still owed once the native-host lock clears.

**Follow-up, 2026-09-16**: the lock cleared on its own by the next session (closing the browser, per
the gotcha's own note, is the usual fix) — `npm run build:no-shared-v2` → `npm run build:shared-v2` ran
clean, and `grep` confirmed `getMotionDetectionConfig`/`motionDetectionRois`/`clip-path` (the REQ-PLY-137
fix that landed in the meantime, on top of REQ-PLY-136) present in both `dist/` targets' vendored
`external-lib/rtsp-over-websocket.esm.js`. No `device.ts` change was needed for REQ-PLY-137 itself — it
only touches how `OnvifOverlay` renders the `rois` this repo already passes through unchanged.

## Motion Detection ROI shape type (FR-8.13) — the first `attributes.cgi` capability flag in this whole family that's device-wide, not per-channel

Added 2026-09-16, requested directly by the user as a same-day follow-up right after REQ-PLY-137
(exact-polygon ROI rendering) shipped, with the exact `attributes.cgi` attribute given
(`<attribute name="ROIType" type="enum" value="Polygon" accesslevel="admin"/>`). Worth recording because
it broke an assumption every earlier FR-8.x capability flag in this feature area shared without anyone
having to think about it: `BoxTemperatureDetection`/`TemperatureDifference`/`EarlyFireDetection`/
`VA.MotionDetection` are all **per-channel** (`Eventsource/Support/<Channel N>/<Flag>`,
`detectEventsourceSupportFlag()`'s own `parseAttributeSectionByChannel` call). `ROIType` (and its
sibling `MaxROI`) are **device-wide** instead — confirmed, same trick as REQ-PLY-136's own
`VA.MotionDetection` lookup, by `grep`-ing the player library's `AttributeService.ts` first:
`mAttributes.ROIType = xmlParser.parseAttributeSection(response.data, 'Eventsource/Support/ROIType')`
uses `parseAttributeSection` (no channel indexing at all), not `parseAttributeSectionByChannel`. Had
this not been checked and `detectEventsourceSupportFlag()` been reused as-is (with a `channelIndex`
that doesn't apply to this flag), the per-channel `Channel[N]` lookup would have silently found nothing
and always fallen through to the "not found" default — a plausible-looking bug that would only surface
as "the ROI still looks wrong" on some devices, hard to distinguish from REQ-PLY-137's own already-fixed
issue.

**How to apply**: don't assume a new `attributes.cgi` flag shares its sibling flags' scope (per-channel
vs. device-wide) just because it lives in the same `Eventsource/Support` group/category — check
`AttributeService.ts`'s own parse call (`parseAttributeSection` vs. `parseAttributeSectionByChannel`)
for that *specific* flag before writing a new `detect*()` helper, same as always confirming the XPath
itself rather than guessing.

## Motion Detection ROI/event follow-up fixes (REQ-PLY-139) — no `device.ts` change needed, same as REQ-PLY-137

Added 2026-09-16, requested directly by the user with real device data (a stuck-blink report and a
screenshot showing a large filled ROI covering the video) within hours of FR-8.12/8.13 shipping. Both
fixes are entirely inside `@melchi45/rtsp-over-websocket` — a parser change (an inactive Motion
Detection event with no `Window` index, confirmed live, now clears every active window instead of
being dropped) and an `OnvifOverlay` rendering change (ROI boxes are hollow again — a real CSS border
for Rectangle-mode, an `evenodd` `clip-path` ring for Polygon-mode — instead of REQ-PLY-137/138's
filled interior). This repo's `device.ts` code (`player.motionDetectionRois`/`motionDetectionRoiType`)
is untouched by either fix, same "no wiring change needed" shape REQ-PLY-137's own entry already
established. Verified: `npm run build:no-shared-v2` → `npm run build:shared-v2`, `grep` confirmed
`onvif-motion-detection-roi-ring`/`onvif-motion-detection-roi-rect`/`path(evenodd` present in both
`dist/` targets' vendored `external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js`. See
`@melchi45/rtsp-over-websocket`'s own `docs/SRS.md` REQ-PLY-139/`MEMORY.md` for the full technical
writeup.

## Motion Detection re-show wiring (FR-8.14) — new module mirrors `earlyFireDetection.ts` but is simpler, no poll involved

Added 2026-09-16, requested directly by the user right after FR-8.12/8.13 shipped. `motionDetection.ts`
is a near-copy of `earlyFireDetection.ts`'s own `onEarlyFireDetectionShow()`/`setupEarlyFireDetection()`
shape (listen for a player DOM event, re-fetch via `SunapiManager`, push the result back into the player
via a property setter) — worth noting the ONE place it's genuinely simpler, not just shorter: Early Fire
Detection's own listener has to branch on `!detail.visible` to *stop a poll*; Motion Detection's ROI
endpoint has no poll at all (a one-shot fetch, same as the pre-existing FR-8.12 eager fetch), so
`onMotionDetectionShow()` just returns early on `visible: false` with nothing further to do. Don't
copy the poll-stopping branch reflexively when porting this pattern to a future capability that also
has no poll — check whether the new endpoint actually needs one before assuming the template requires
it.

## SIP Call button outlived its SUNAPI connection; StartVMS failures were silent (2026-12-02)

Reported against a real device (192.168.44.40). Three separate things, fixed in `src/shared-v2/modules/sipCall.ts`/`device.ts`:
- Nothing ever turned SIP off: the `#sip_call_field` and `SunapiManager`'s 500ms `action=check` poll stayed alive after SUNAPI Off / init failure / reconnect. `resetSipCall()` now runs on all three. Teardown goes through the public `detectSipSupport(null)` (→ `supportSIP=false` + `stopSipCallPolling()`), because `stopSipCallPolling()` itself is private and `dettach()` would also null the client.
- `SunapiManager._callState`/`_testCallState` are private, survive reconnects, and the poll only dispatches on a change against *them*. So re-enabling the UI must render from the `callState`/`testCallState` getters, never a hardcoded `Idle`, or a device reporting the same value as the stale one never produces an event.
- `request()` resolves any HTTP 200, so a `{"Response":"Fail","Error":{"Code":610,"Reason":"Already in a call"}}` body from StartVMS was silently dropped. Now popped up. That 610 came from the camera's own SIP state machine being stuck in-call (`state=4` in its log), not from this page.

## BestshotFilter wiring: set via attribute, not the numeric property setter (FR-6.13)

`#bestshotfileter` + `#use_bestshotfilter` were two "Known dead controls" (disabled select, no
listener) in both UI trees. Wired in `src/shared-v2/` (`videoControl.ts`'s `setbestshotfilter()`/
`onchangeusebestshotfilter()`, v2.74 / DESIGN v1.97) to the player's existing bestshot filter — the
same "the capability was always there, just never called" situation as `#forward`/`#backward`.

Non-obvious bit, kept here so nobody "simplifies" it back: we set the filter through the
**attribute** (`player.setAttribute('bestshotfilter', select.value)`), *not* the public
`set bestshotfilter(v)` property, even though every sibling control (`#renderer_type`,
`#audio_encoder_mode`) uses a property. Two reasons:

1. `@melchi45/rtsp-over-websocket`'s `set bestshotfilter(v: number)` takes a **numeric** enum index
   (0..4) and validates it (`parseInt(String(v),10) < 0 || Object.keys(enum).length <= v` throws).
   The `#bestshotfileter` `<option>` values are **strings** (`Person`/`Face`/`FaceRecognition`/
   `Vehicle`/`LicensePlate`). The `RTSPOverWebSocketBestshotFilter` enum is NOT bridged onto
   `window` in this tree (unlike `RTSPOverWebSocketPlayType`/`PlayState`/etc. in
   `legacy-globals-bridge.js`), so there's no clean in-tree way to map the string to the index.
2. The player's `observedAttributes` includes `bestshotfilter`, and its `attributeChangedCallback`
   forwards the raw string straight to the private `setBestshotFilter(value)`, which lower-cases and
   matches `person`/`face`/`facerecognition`/`vehicle`/`licenseplate` — i.e. it's string-native.

Passing the string to the numeric property setter happens not to throw (its range check is
`false` for a `NaN`, then it calls the same private `setBestshotFilter`), but that's incidental —
the attribute path is the documented, string-accepting one. `#use_bestshotfilter` unchecked does
`removeAttribute('bestshotfilter')` → `setBestshotFilter(null)` → no filter. Not in
`dead-controls-deviation.spec.ts`'s `DEAD_CONTROL_IDS`, so no equivalence-test change was needed.

## SIP call status over the SUNAPI WebSocket DataStream (FR-8.15, 2026-12-14)

hanwhavision/wisenet_product PR #939 added `get_sip_call_status` to the camera's WebSocket
DataStream (`ws(s)://<device>/ws/datastream`, JSON-RPC 2.0, `req_type` once/start/stop, 1s pushes
after start). `sipCallStatusSocket.ts` subscribes to it and stops `SunapiManager`'s 0.5s
`network.cgi?msubmenu=sipcall&action=check` poll — at the user's request.

Non-obvious points:

- **A browser WebSocket cannot authenticate to it.** The upgrade request gets `401` +
  `WWW-Authenticate: Digest`, and Chromium (Edge Canary 161) answers none of: URL userinfo
  (`wss://user:pw@host/...`), an auth cache primed by a prior XHR digest, or an extension's
  `chrome.webRequest.onAuthRequired` (+`webRequestAuthProvider`) — the listener is never even
  invoked for the WebSocket handshake. `Origin` is not the problem (Node `ws` with a
  `chrome-extension://` origin and a Digest header connects fine). So the socket goes through the
  native host: `wsOpen` gained optional credentials (one Digest retry) and `wsSend` gained
  `binary: false` (JSON-RPC needs text frames; the RTSP stream still sends binary). Extension-only;
  the nodejs example page keeps polling.
- **Polling is stopped only after `subscription_id` arrives**, and restarted if the socket drops.
  Firmware support can't be predicted — both lab units (TID-A800 .32, TID-A801 .33) report
  `99.99.99_20230305` yet have the endpoint — so it's try-then-fall-back.
- **Uses the package's TypeScript-private `stopSipCallPolling()`/`startSipCallPolling()`**
  (feature-detected at runtime). The public `detectSipSupport(null)` also stops the poll but flips
  `supportSIP` to false, which `resetSipCall()` relies on meaning "SIP off for this connection".
  If the package ever exposes a public pause/resume, switch to it.
- **Testing polling counts**: with the cert-bypass checkbox on, `SunapiManager`'s requests go
  through the native port, invisible to Playwright's `page.on('request')`; count them by wrapping
  `chrome.runtime.connectNative(...).postMessage` in the page. Plain HTTP with bypass off wasn't
  usable either: after one HTTPS visit the camera's HSTS header makes the browser upgrade
  `http://` SUNAPI requests to https, which then fail on the self-signed certificate.
- **SIP-capable models only** (user requirement): both the polling and the WebSocket run only when
  `attributes.cgi` reports `Network/Support/SIP`. The channel re-checks it on the start answer and
  before restarting polling, so a reconnect to a non-SIP model mid-handshake can't leave polling
  wrongly stopped or restarted.
- **Where the tests live**: the Playwright suite only drives the nodejs page (`IS_EXTENSION=false`,
  no native host), so the extension path's rules are unit-tested instead. That's why the logic is
  in the DOM-free `sipCallStatusChannel.ts` (transpiled in memory with esbuild by
  `tests/unit/sip-call-status-channel.test.js`), and `tests/unit/native-host-ws-digest.test.js`
  spawns the compiled host against a local Digest-protected `ws` server. Both run in
  `npm run test:unit`, which CI (`ci.yml`) and `release.yml` already run. Playwright
  `sip-call.spec.ts` covers the non-SIP model (TC-62) and the nodejs polling path (TC-63).

## Fisheye dewarp (FR-6.14, 2026-12-15)

`src/shared-v2/`-only on the page side. For cameras whose `attributes.cgi` reports
`Image/Support/FisheyeLens`, the page works out the lens and sets the player's `fisheye` property; the
player's own right-click menu then has a **Dewarp** group (Original / Dewarp / Panorama / Double Panorama /
Quad / Rotate / Hemisphere / 1O+3R / 1O+8R / 4R). See `docs/window-ui/SRS.md` FR-6.14 and DESIGN v2.03.

- **The dewarp UI lives in the player package, not here.** A first version (same day, never committed) had a
  page-side Dewarp switch and its own WebGL overlay; the user asked for the layouts in the player's context
  menu, shown only for fisheye cameras, so the rendering moved into melchi45/rtsp-over-websocket
  (`src/player/util/fisheyeDewarp.ts` math + `FisheyeDewarpView.ts` WebGL1 shader, element properties
  `fisheye`/`fisheyeDewarpMode`, event `changefisheyedewarp`). The page owns only the lens
  (`fisheyeLens.ts`) and the image-circle check. That package change must be published/linked for the menu
  to exist; with an older bundle the page reports "no Dewarp menu" in `#fisheye_status`.
- **SUNAPI has no FOV/projection.** Checked live on an XNF-A8014R (192.168.212.88): `attributes.cgi`
  gives only `FisheyeLens`/`DewarpedView`/view modes, and `image.cgi?msubmenu=fisheyelens` gives
  `LensModel=AL1`, `CameraPosition`, `RPLNumber` — `AL1` is an undocumented code. So the FOV and
  projection come from `fisheyeLens.ts`'s `FISHEYE_LENS_PROFILES`, keyed by `deviceinfo` `Model`.
  Only add an entry after confirming BOTH the FOV and the projection from a datasheet/product page;
  unknown models fall back to the package default (equidistant 170°) and are labelled "unverified".
  Only `CameraPosition=Ceiling` has been seen on a device; `Wall`/`Ground` are mapped by name (TODO in code).
- **The legacy 170° equidistant model was wrong for this camera.** Hanwha's product page lists the
  XNF-A8014R as 185° stereographic; at mid-radius the two differ by ~12.7° of ray angle. An attempt to
  measure the FOV automatically from the picture (plumb-line fit on ceiling grout lines, no OpenCV)
  could NOT tell 170° from 190°: selecting lines with any model just returned that model (selection
  bias), and model-free line chaining didn't yield enough long lines. Don't retry that as an
  "automatic FOV" feature without a calibration target; the table is the reliable source.
- **Why not the package's `Fisheye3D`/`Fisheye3DMulti`**: both preserve legacy `ReferenceError`s
  (`Fisheye3D` throws `livecanvas is not defined` every frame for a `<canvas>` source — the player's
  default renderer), use three@0.84 meshes and draw a single view. The new view is one fragment shader that
  computes each output pixel's ray and maps it through the lens projection, so every layout is just a list
  of viewports. All views are right-handed (right, down, forward) bases of the lens frame (x right, y down,
  z optical axis) — pure rotations, never mirrors; the package's vitest suite checks this per mount.
- **The test camera is installed facing UP** (the "floor" in its picture is the ceiling grid with lights)
  while configured `CameraPosition=Ceiling`, so with the reported mount its dewarped views are upside
  down. That is correct for the configured mount; forcing `mount: 'ground'` renders it upright (checked).
- **Statistics panel stays above the dewarp view** (z-index 1000 vs 1) on purpose — it is a panel the user
  turned on. In the small Playwright player it covers the right half, so TC-68 drags the bottom-left view.
- **SunapiClient text responses**: success is wrapped as `{ data }`, and without `isText` a
  `a.b.c=value` body is turned into a nested object. `fisheyelens` is requested with `isText=true`
  and parsed from the raw text.
- **Image circle check**: measured on a ≤256px copy, so it must be compared against that copy's size,
  not the original frame (a first version did the latter and always reported a 45% offset). "No circle
  found" is only logged — a WebGL canvas without `preserveDrawingBuffer` can read back blank.
- **Verification**: the camera became unreachable during the work (ping loss, HTTP/HTTPS resets), so the
  check used the real XNF-A8014R snapshot drawn into the player's canvas: all nine layouts render, straight
  lines come out straight, text reads unmirrored. A live-stream check on the camera is still pending.
- **Reading the player's WebGL canvas**: it has no `preserveDrawingBuffer`, and reading it from rAF returned
  blank pixels two frames after a draw (measured), so the dewarp view would flash black on a 30fps stream.
  The package's `CanvasRenderer` now signals `rtspframedrawn` after each draw and the view uploads in that
  same task. TC-70 simulates exactly this (WebGL canvas redrawn at 30fps outside rAF) and fails without it.

## ONVIF event popups: pop on edges, not on messages (2026-12-16)

Requested directly by the user (window-ui SRS FR-12.9). Decisions that aren't obvious from the code:
- **Parsed page-side, not taken from the player.** The player package's `onvifMetadata.ts` only
  parses a few topics for its own overlays and exposes none of them; the public `meta` event gives
  `{ xml, json }` and `xml` is always set. A generic `DOMParser` parser covers every topic.
- **One `indexOf('NotificationMessage')` before any parsing.** `meta` can fire per video frame
  (TC-54a sends 400 analytics frames); only rare event payloads pay for `DOMParser`.
- **`Initialized` never pops.** It replays every property's current state on stream start, which
  would burst a toast per rule on every Play. It still records the state, so a following
  `Changed` true is not an edge.
- **An "off" without `tt:Key` clears every key under that topic + Source.** A real Wisenet motion
  off omits which window (see the player's `OnvifMotionDetectionEvent.windowIndex`).
- **Relay's state is `LogicalState="active"/"inactive"`, tnssamsung motion's is `Motion="1"/"0"`**,
  so the on/off reader accepts true/1/active/on and false/0/inactive/off.
- **Independent of `#use_onvif`.** That checkbox exists to cut log-panel cost; alerts must survive it.
- Testing gotcha: after clicking a toast's ×, the pointer stays over the stack, so the next toast
  appears under it and hover-pause keeps it alive. Move the pointer away before asserting
  auto-dismiss (TC-T2).

## Stream-stall loader and the player's one-listener-per-type rule (2026-12-16)

Reported directly by the user: the player's `div#loader.loader` stayed on screen after playback had
stopped (window-ui SRS FR-6.15). Non-obvious points:
- **The loader is the player package's**, not this repo's: with `element.loading = true` it appends a
  new `div#loader` on every `waiting` event, and skips removing it once the player is STOPPED. The page
  now sets `loading = false` and draws its own overlay (`streamLoader.ts`), shown only while PLAYING
  with no video progress for 2.5 s or an explicit `waiting` true. A proper fix in the package
  (melchi45/rtsp-over-websocket) is still open.
- **`RTSPOverWebSocket.addEventListener` keeps only ONE listener per event type** and silently ignores
  the rest; its `dispatchEvent` sets `target` but never `currentTarget`. A second module calling
  `element.addEventListener('statechange', …)` simply never fires — this is why FR-4.12's stream
  indicator never worked. Subscribe through `playerEventHub.ts`'s `subscribePlayerEvent()` (fed by
  `playerEvents.ts`'s `fanOut()`), and identify the player via `event.target`.
- **`#use_waiting_icon` is no longer a dead control** on the new page; TC-25's list dropped it.

## 1.4.2: rtsp-over-websocket 1.1.21, video frozen by the camera's audio clock (2026-12-28)

Reported: on a TNM-C2712TDR, channel 1, the RTP counters rise but the picture stands still, and the player buttons
seem broken. The camera stamps the audio 30 s behind the video, and the player dropped all of it; MSE plays only
where both tracks have data. Fixed in the package (its REQ-PLY-151), nothing in this repo changed.

- **PLAYING, the button states and the RTP statistics do not show that the picture moves.** When checking
  playback on a camera, compare `video.currentTime` and `getVideoPlaybackQuality().totalVideoFrames` twice. The
  FR-4.11 fix of the same day was "verified" on channel 2 while channel 1 already showed `currentTime` 0.
- **A test browser and a real camera**: the camera sends HSTS, so `http://` becomes `https://`; Chromium then
  waits for a login dialog on the Digest 401 (Playwright: `httpCredentials`).
- 1.1.21 also stops installing `express` and `three` with the player, hence the large `package-lock.json` diff.

## `npm audit` does not show what the player bundles (2026-12-28)

ROADMAP S1. The player's `dist/` is a Vite bundle, so the packages inside it are the ones installed when **it** was
built. This repo's lock file and `npm audit` say nothing about them, in either direction:

- `fast-xml-parser`: audit reported 5.11.1, but the published 1.1.21 already contained a fixed version. The player
  repo doesn't track its `package-lock.json`, so its publish workflow installs the newest version in range. The
  lock file bump here only clears the report; the extension's files don't change.
- `three@0.84.0`: audit went quiet when it became a devDependency of the player, but it stayed in the bundle until
  1.1.23, which removed it with its two unused classes `Fisheye3D` and `Fisheye3DMulti` (2026-12-31).
- To check, search the published `rtsp-over-websocket.esm.js` for code that only one version has. A player built
  locally (the `node_modules` symlink) can hold older packages than the published one.

## Camera tour: one login attempt per camera (2026-12-29)

ROADMAP F29, SRS FR-2.17. The tour connects through the normal Connect path and has no login of its own.

- **A refused login takes the camera out of the tour.** One attempt per round would add up to an account lock (490).
- **`readyState` alone does not tell that the new camera plays**: after a change it is still PLAYING until the old
  stream has stopped. The tour also asks for the `connected` phase, which a selection resets at once.
- **Dialogs are off during a tour** (`setMessagesQuiet()`): the first refused login opened the error dialog, which
  covered the video until somebody closed it. Found by TC-124.
- **The user takes over** by any click on the player or connection buttons, or by another Hostname. The tour itself
  calls functions, not these buttons, so it does not end itself.

## Multi-camera view: what several players on one page need (2026-12-29)

ROADMAP F5, SRS FR-2.18. Read in the published player 1.5.2 ships; the video itself was first checked on real cameras after the release (last entry of this file).

- **One `SunapiManager` per tile.** The player lets its `sunapiClient` compute the RTSP digest answer, so a shared client
  would sign with another camera's login. `state.getSunapiManager()` stays with the page's own player.
- **`loading` must be false on every player.** With the package's own loader, one element collects all `#loader` elements of
  the document and calls `this.removeChild()` on them, which throws for another element's.
- **Removing the element is enough to stop it**: its `disconnectedCallback()` calls `stop()`. The `NativeSunapiClient` has to
  be closed as well, or the page's shared native host process stays.
- **The player reconnects by itself after a lost stream, but not after 0x0206 / 0x020B** (RTSP 401 / 490).
- **Tiles are not in `#player_list`** and get no handler of `setupPlayerEvents()`: those write into the connection card.
- **A refused login is recorded even when its tile is gone.** After a quick change of page the 401 arrives late; dropping
  it with the other stale answers would ask that camera again on the way back.

## Several channels of one camera: keep the players where they are (2026-12-29)

ROADMAP F36, SRS FR-5.4, in `multiViewDialog.ts`.

- **Moving a `<rtsp-over-websocket>` in the DOM stops it** (`disconnectedCallback()`), so `replaceChildren()` with the same tiles
  in a new order would reconnect all of them. Tiles stay where they are; CSS `order` sorts them.
- **One `SunapiManager` per channel, not the page's**: the package's `SunapiClient` counts 401 answers in one shared `authCount`,
  so when a nonce has expired, the second of several parallel requests gives up. A new manager starts with the digest
  challenge that the package keeps per camera, so its login normally needs no 401 at all.
- **But their logins are queued per camera**: in parallel, a password changed after Connect would count as four failed logins.
- `MaxChannel` can be missing from `deviceInformation.attributes`: through the native host the answer may stay XML text.

## First check of 1.5.3 on real devices: HTTP login and black tiles (2026-12-29)

PNM-C20000QB, PNM-C32083RVQ (4 channels each), TID-600R, TID-A800, TID-A801, NHP-P400 (`DeviceType` ACS) and SPM-4210 (I/O box).

- **HTTP devices failed with "Could not connect" after 5 s**, headless and headed. The player's `SunapiClient` sends `XClient` only
  with `serverType: 'camera'`; this page uses `grunt`, so the camera answers `Digest` instead of `XDigest`, and the browser opens
  its own login window. Sending `XClient` is not enough: the PNM-C20000QB answers `Digest` with it too. Hence the native host
  (`sunapiLogin.ts`, SRS FR-4.13). The earlier note about `httpCredentials` in 1.4.2 is the same window.
- **`PLAYING` is only the answer to RTSP PLAY.** The I/O box gives it and never sends a picture. `timestamp` comes with each
  picture; the tiles use it now.
- **Some devices answer an unknown SUNAPI call with 200**: `{"Response":"Fail"}`, or just `NG`. Check the content, not the status.
- **`dist/` can be in use while testing**: Edge with the extension loaded holds `native-host/`, and a build then stops half-way.

## Channel grid: one selected player among several (2026-12-29)

ROADMAP F38, SRS FR-5.5, `channelGrid.ts`. It replaced the dialog of the entry "Several channels of one camera"; what that says about
players still holds. Checked on a PNM-C32083RVQ (4 channels, HTTPS).

- **`player.ismute` throws when the stream has no audio** ("The current profile is not support audio in."). The mock tests passed, but on
  the camera the exception cut `select()` short: the channel was marked, and enlarging it did not change its profile. Hence
  `hasSound()`, and a channel in the test that throws the same way.
- **`profile` and `profile_number` clear each other.** Setting the other one to `null` first throws inside
  `attributeChangedCallback()`; the browser reports that as a page error, not to the caller.
- **`player.GMT` can be text**, when it was set through the attribute, and its setter refuses text.
- **`player.stop()` sets `readyState` at once, but `STOPPED` arrives later.** To play another profile, wait for the event; until the first
  answer to PLAY, `readyState` is still `STOPPED` although a stream is on its way.
- **The package enters fullscreen on a double-click** (`ondblclick`), so the grid catches it in the capture phase.

## Saved accounts: whose account is in the connection card (2026-12-29)

A saved account has to be in the card's fields, because the player and the SUNAPI login read them. Two traps:

- Setting them with their `change` events reconnects the camera that is still connected, with the next camera's account.
  `savedAccountLogin.ts` sets the fields and the player without events.
- Left there, one camera's password would be sent to the next address the user chooses or types. `restoreTypedAccount()` therefore
  runs first for every other device; for a typed address in the capture phase, before the field's own handler connects.

A refused saved account is marked and not tried again: the batch check, tour and 2×2 view together would soon lock the device.
Do not add a retry. Spec: `docs/saved-accounts/`.

Connect saves the account that its login was started with, passed along to the device information. The card's fields can belong to the
next device when that answer comes, as in the camera tour.

The check at the start stops after 5 refusals in a row and leaves out saved devices that did not answer the discovery: another device
can have that address, and would get the password. A locked device (490) keeps its account, a refused one (401) does not.

The warning without HTTPS is a line, not a question, and CSS shows it in the card: the page sets the HTTP/HTTPS radios without an event.

An installed Chrome may start through a launcher that sets its own home, so TC-EXT-11 looks for the key file only with
Playwright's Chromium (as in CI).

## Dropped frames: what the browser counts (2026-12-29)

ROADMAP F5, measured for the 2×2 view.

- **`droppedVideoFrames` also counts frames that were never drawn**: a playing video in a hidden dialog had 100% "dropped", the
  same video 0% once it was visible. Measure in a visible window.
- **Count shown frames with `presentedFrames`** from the `requestVideoFrameCallback()` metadata, not by counting the callbacks: the
  browser may skip callbacks. Counting them gave 41% missing for a 1280×720 stream; `presentedFrames` gave 1% in a later run of what was
  probably the same camera.
- **Limit such a test to cameras that take the account.** A camera tour over the whole list, started by mistake, signed in everywhere and got
  at least 18 refusals. Starting a tour again forgets which cameras refused.
- **One run says little**: a PNM-C32083RVQ lost 0.2% or 36% of the same channel, by connection (ROADMAP M8; cause in the entry of 2026-12-30 below). The first headless check's 38% may
  have been the same. NHP devices have no video at all.

## The player's synchronous request froze the page (2026-12-30)

First seen as TC-129 failing now and then in CI: `page.reload()` never ended. Not the test's fault. With real HTTP servers instead of
`page.route()` it happened more often: 27 of 37 runs, each with up to 25 reloads of the 3×3 view.

- **Cause**: `player.sunapiClient = …` makes the player send `getclientip` with a synchronous `XMLHttpRequest` (its own manager has `async: false`;
  no property changes that). Nine cameras are nine stops of the whole page, each as long as the camera needs. A reload in between can hang
  Chrome for good. The CPU is idle and the debugger gets no answer.
- **Fix**: `attachSunapiClient()` instead of assigning `sunapiClient`. After it: 0 of 16 runs.
- **Do not send the others at the same time as `getclientip`**: the client counts refused logins over all its requests, so two answers with a new
  nonce look like a wrong password.
- **Real HTTP servers under the cameras' own addresses**: start Chrome with `--host-resolver-rules=MAP 10.0.0.* 127.0.0.1:<port>`.

A fix in the player itself (`@melchi45/rtsp-over-websocket`, `getClientIp()`) would make the wrapper unnecessary.

## Frames shown too late: the H.264 header decides how long the decoder waits (2026-12-30)

ROADMAP M8: a PNM-C32083RVQ lost 0% to 36% of its frames, by connection. Fixed in the player ([PR #11](https://github.com/melchi45/rtsp-over-websocket/pull/11)),
used here since `@melchi45/rtsp-over-websocket` 1.1.22.

- **Cause**: the SPS has no `bitstream_restriction`, so the decoder holds back as many frames as the level allows: 6 at 640×480 and level 2.2,
  0.6 s at 10 fps. Live runs 0.55 to 0.85 s behind the newest frame. "Six more frames must arrive first" predicted 95% of the frames correctly.
- **More frames per second hide it**: the wait is a number of frames, not a time. The 4K channel (15 fps) lost none, and a 2592×1944 camera at 30 fps,
  whose header has the same gap, lost almost none.
- **Smoothing the display times is no cure**: 21% lost instead of 0.4%.
- **Provoke it instead of waiting for a bad connection**: move `currentTime` of the video 0.25 s forward. The current player then loses 28%, the
  changed one 1%.
- **The camera repeats the SPS inside its I-frames**, and the decoder takes the newest one. So it has to be changed there too, not only in the init segment.

## Video analysis: what the measurement decided (2026-12-31)

ROADMAP F40, `src/shared-v2/modules/analysis/`, [docs/video-analysis/](../video-analysis/DESIGN.md).

- **No WebGPU and no larger model**: YOLOX-Nano takes 0.1 to 0.2 s per picture on one processor thread, and Tiny took three times that and found less.
- **YOLOX wants blue, green, red from 0 to 255.** With red first or divided by 255 it still finds something, so a mistake there looks like a weak model.
- **An answer is dropped when the player shows another element by then.** Tiles and cameras change while the model runs.
- **An SVG with the picture's size as `viewBox` lies on an `object-fit: contain` video by itself.** Calculating the position would need the zoom too.
- `onnxruntime-web` is 150 MB in `node_modules`; one WebAssembly file and the bundled worker of it go into the extension, nothing into the npm package.

## Recording: why the native host writes, and why the file changes at its end (2026-12-31)

ROADMAP F41, [docs/recording/](../recording/DESIGN.md).

- **The browser's file access does not suit a recording.** `createWritable()` writes to a copy that replaces the file on `close()`: a crash loses everything, and
  `keepExistingData` copies the whole file for each append.
- **A fragmented MP4 survives a power cut but many players cannot seek in it; an ordinary one is lost without its end.** So it is written fragmented and turned into an
  ordinary one by an appended `moov` and 16 changed bytes at the start.
- **The player's segments could not be used as they are**: their `trun` does not say which sample is a key frame.
- An error that comes after Stop (the end could not be written) must still be shown: `Recorder.failure`.

## Recording as MPEG-DASH: a static manifest, and codecs from the SPS (2026-12-31)

ROADMAP F41, [docs/recording/](../recording/DESIGN.md).

- **The manifest is `static` from the first segment on.** With `dynamic` a crash would leave a recording that players treat as live for ever.
- **`codecs` comes from the SPS**, not from the `avcC`/`hvcC` fields: those are what the player was told, and `avc1.000000` makes every player refuse the video.
  Chrome also refuses an `avcC` whose own fields are 0, so a test that feeds `VideoTagPlayer` must pass `profileIdc` and `levelIdc`.
- ffmpeg opens a local `.mpd` only by an absolute path; with a relative one it says "No such file or directory".

## Recording several cameras: two gaps that only a test with a camera that is down showed (2026-12-31)

ROADMAP F41, [docs/recording/](../recording/DESIGN.md) FR-6, TC-EXT-17.

- The retry was first set only when a stream failed **during** the recording; a camera that had failed before Record was pressed was never tried. `start()` now calls `retry()`.
- Closing the view while it recorded skipped the unlock, so the buttons stayed disabled the next time. `closed()` calls `lock(false)` itself.

## Recording: old files are deleted by a list, not by their names (2026-12-31)

ROADMAP F41, [docs/recording/](../recording/DESIGN.md) FR-8, REC-8.

- A name like `192.168.0.10_ch1_…mp4` proves nothing: the user may have put a copy there. The host therefore notes path, device and file number (`dev:ino`) of what it makes.
- The list is one file a day that is only appended to. Two host processes can record at once (Tools tab, multi-camera view), and a rewritten list would lose entries.
- The test ages files with `utimes` and moves `now`: the time in the list counts too.

## Recording on events: the repeated init segment must not empty the buffer (2026-12-31)

ROADMAP F41, [docs/recording/](../recording/DESIGN.md) FR-9, TC-EXT-16.

- The player tells its init segment again for a new session, though nothing changed. Emptying the buffer for it lost the seconds before the event; the file then began with the event.
- `OnvifEventEdgeTracker` (popups) is no source for "is it going on": it has a 5 s pause per event and drops the "off".

## Evidence files: signed, and in the folder for MPEG-DASH (2026-12-31)

ROADMAP F31, [docs/recording/](../recording/DESIGN.md) FR-10.

- A checksum alone does not show tampering, so it is signed. The key stays on the PC: another PC can only show the key's fingerprint, which has to be compared.
- For MPEG-DASH the file is inside the folder: a file dialog cannot choose files from two folders at once.
- `crypto.subtle` checks ECDSA only in the P1363 form; Node.js signs in DER unless `dsaEncoding` says otherwise.

## Saving a range of Playback: what STOPPED does to it (2026-12-31)

ROADMAP F7, [docs/recording/](../recording/DESIGN.md) FR-11, TC-EXT-18.

- STOPPED clears the player's `endTime` and moves `startTime` (window-ui SRS FR-6.9), so the range is read before the stop and set again after it.
- STOPPED alone does not say that the range is over: the player also stops to connect again.
- A saved range must not go into the list of old recordings: the user chose it, and *Delete after days* would take it.

## Video analysis of several cameras: the time between two turns (2026-12-31)

ROADMAP F40 phase 4, [docs/video-analysis/](../video-analysis/DESIGN.md) FR-7, VA-9.

- The tracker forgets an object after 3 s. With many cameras a turn can come later than that, and then everyone in a zone "enters" it again with each picture. The limit follows the measured time between turns.
- In extension mode also `http://` cameras are asked through the native host, so a page test needs a stand-in for `connectNative` that answers `httpRequest`.

## Event alerts: polling, and an account that is refused (2026-12-31)

ROADMAP F12, [docs/event-alerts/](../event-alerts/DESIGN.md), EA-1 to EA-4, TC-EXT-19.

- A watch that signs in every 3 seconds would lock a camera at once after a changed password. The first refusal of a new challenge ends it, and `background.ts` marks the account in the page's `savedAccounts`.
- `chrome.notifications.create()` with an id that is still shown updates it without a popup, so the old one is cleared first.
- `extension.spec.ts` counts `notifications.create()` calls: those with an id are event alerts, those without are changed cameras (F39).

## Recorded files that did not play: the player's decode clock ran slow (2026-12-31)

ROADMAP M13, issue #183, player 1.1.26 (REQ-PLY-155), REC-11, [docs/recording/DESIGN.md](../recording/DESIGN.md).

- The tests with real cameras recorded soon after connecting, when the offset is still small. **Test a recording after a long time of playing too.**
- Simulated with pictures 33 or 67 ms apart: 29.7 s after an hour, as in the issue.
- Taking away the first offset in the recorder alone is not enough: it grows on during the file, and sound follows the slow clock.

## Setting the time of a device: what is known, and what is not (2027-01-01)

ROADMAP F14, SRS FR-2.24, TC-142, TC-EXT-20.

- There is no SUNAPI document in this repo. The `date` `set` parameters come from two public projects; no real device was changed. That is why a change counts only when the device tells the new setting.
- `Year` … `Second` are local time of the device, not UTC, and a device tells no offset, only two times.
- The page has a global `form { display: flex; flex-direction: row }` (`window.css`): a form with a table in it needs `flex-direction: column`. The tests passed with the broken layout; a screenshot showed it.
- Two dialogs on top of each other both closed with one Escape, as each listens on the document.

## Changing video profiles: two projects, two ways to name a profile (2027-01-01)

ROADMAP F23, SRS FR-2.25, TC-143.

- For `videoprofile` `update` one public project sends `Channel=0&Profile=2&Bitrate=…`, the other `Channel.0.Profile.2.Bitrate=…`. The first is used, as the second also uses `Channel` and `Profile` for `add` and
  `remove`. **If a real camera refuses every change, try the other form first.**
- A SUNAPI error can come with HTTP 200 and a body `NG`. Nothing looks at that body: the setting is read again, and that decides.
- A new codec can change the bitrate too, so all chosen values are sent, also those that are equal now.

## A recording that said "Saved" and was not in its folder (2027-01-01)

TC-EXT-18 failed once in CI: *Saved files: 1*, and an empty folder. The host's offer of a folder filled the field between the focus and the typing, so the path was `…/Videos/Wisenet/tmp/…`. TC-EXT-21 makes that order.
**Never write into a text field from an answer that comes later without looking whether it has the focus**; that it is empty is not enough.

## Video analysis: why parts, and WebGPU without a card (2027-01-01)

ROADMAP F57 to F59, [docs/video-analysis/DESIGN.md](../video-analysis/DESIGN.md), VA-10 to VA-12, TC-EXT-22.

- Small people are lost when the picture is made 416 pixels wide, not in the model: Nano in 2×2 parts finds more than Tiny or S on the whole picture. Look at the input before trying a larger model.
- Chromium has WebGPU without a card with `--enable-unsafe-webgpu --use-webgpu-adapter=swiftshader`. That proves the way and the result, never the speed.
- A real street picture for TC-EXT-22: `ANALYSIS_CROWD=<png>`, `ANALYSIS_MODEL_TINY=<onnx>`, `ANALYSIS_DOWNLOAD=1`; CI runs it with an empty picture.
- Skipping parts that stand still looked like the answer to "slow with many people" and is not: measured on a busy street, 96% of the parts still change. Measure an idea on the case that was complained about.

## Comparing people between cameras: the picture, the model file, the limits (2027-01-01)

ROADMAP F60, [docs/video-analysis/SRS.md](../video-analysis/SRS.md) FR-10, VA-15, VA-16, TC-EXT-23.

- Cut a person out of the picture that was analyzed, never out of the `<video>`: half a second later the box is beside the person.
- The first model that was looked at (Intel `person-reidentification-retail-0287`, 3.5 MB, Apache 2.0) is on a host that the cloud PC may not reach, so it was not tried. It is ten times smaller: worth a look if 29 MB is too much.
- A first measurement with 5 tracks said 40% and meant nothing. With 24 tracks, compared only with people who were in the picture at the same time (who are surely others), it was 83%.
- Real pictures for TC-EXT-23: `ANALYSIS_PEOPLE=<folder with a.png, b.png and the model>`; CI skips it.
- `rulesOf()` gave a new `[]` each time, and the multi-camera view compares it with `!==`: a camera without zones got a new tracker with every picture. Nothing showed it until somebody had to be followed there.

## Usual times: what was not watched, and why no network (2027-01-02)

ROADMAP F63, [docs/video-analysis/SRS.md](../video-analysis/SRS.md) FR-12, VA-20, VA-21.

- The kept visits of F49 can't tell what is usual: an hour without a visit is either empty or was never looked at. So the watched time is kept beside each number. The same question came up for outages.
- A network was the plan. On made-up counts a mean per hour and kind of day was nearer to the truth with 2, 4 and 8 weeks, and gave fewer wrong messages. Compare with something simple before training anything.
- What people do (ways of walking, order of events) needs labelled tracks of real cameras: ROADMAP F67.

## Plain RTSP for the player: what the relay has to hide (2027-01-02)

ROADMAP F52, [docs/onvif-live/DESIGN.md](../onvif-live/DESIGN.md), OL-3, OL-4, TC-EXT-31.

- The player compares header and codec names by case, stops at a codec it doesn't know, and needs `a=rtpmap` for static types. In `a=fmtp` it reads `(\S+)(?=;|$)`, which takes in the parameters that follow: a space behind each `;` ends it.
- It connects again by itself after an error. With a wrong account that would be one more attempt each time, so the window stops the player as soon as the host tells a problem.
- An RTSP server for hand checks that is not ours: `gir1.2-gst-rtsp-server-1.0` from apt with a few lines of Python, with Digest. MediaMTX could not be fetched here.
