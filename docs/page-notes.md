# Notes on each part of the web page

What to know before changing a part of the page (`src/shared-v2/`, `src/component/`, `src/common/`).
Moved from [`CLAUDE.md`](../CLAUDE.md), which keeps the rules that must never be broken. Each section
names the full spec of its part.

## Discovery: Table and Star Topology

The discovery result panel has a Table/Star Topology toggle with a Group by selector
(`#discovery_view_type`/`#discovery_topology_group_by` in `window.html`,
`renderDiscoveryTopology()` in `window.ts`) — read
[`docs/star-topology/`](star-topology/) (MRD/PRD/SRS/DESIGN/TC) before changing
grouping, search-filter, or `vis.Network` interaction behavior there; `docs/architecture.md`'s
"Discovery result views" section is only a brief pointer to it, same as for
`docs/native-https-proxy/`.

Cameras of other vendors (`modules/onvifDevices.ts`, SRS FR-2.19) are drawn in the list too, but never add them to
`state.dataSet`: its actions sign in with the Wisenet account. Use `shownRows()` to draw or export, `visibleRows()` for anything that connects. Their live video has a window and a player of its own (`modules/onvifLiveDialog.ts`): read
[`docs/onvif-live/`](onvif-live/) first. What differs between vendors belongs into the host's `rtspRelay.ts`, not into the player.

## Switches

Every switch/toggle-looking control in `window.html` (dark mode, HTTP/HTTPS, Live/Playback, the
Playback 1 Day/3 Month range, SUNAPI On/Off) is mounted through `src/component/switch/`'s
`mountSwitch()`, not hand-rolled markup — read [`docs/switch-component/`](switch-component/)
(MRD/PRD/SRS/DESIGN/TC) before adding a new switch or changing an existing one's variant/options/
CSS.

## Collapsible panels

The three collapsible log panels (Debug Information, Discovery, RTSP) are built on native
`<details>`/`<summary>` via `src/component/disclosure/`'s `mountDisclosure()`, not a hand-rolled
`aria-expanded` widget — read [`docs/disclosure-component/`](disclosure-component/)
(MRD/PRD/SRS/DESIGN/TC) before adding a new collapsible panel or a new header control to an
existing one.

## Log panels: scroll, search and memory

Each of `src/shared-v2/`'s four log panels (Debug Information/Discovery/RTSP/ONVIF Information)
has a sticky-scroll pause/resume + search bar (plain-text or regex, Prev/Next line navigation)
underneath its `<textarea>`, mounted via `src/component/textarea-search/`'s
`mountTextareaSearch()` — unlike `mountSwitch()`/`mountDisclosure()`, this one DOES generate its
own markup (there's no pre-existing search UI to progressively enhance). `helpers.ts`'s
`scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()` are gated on its
`shouldAutoScrollToBottom()` — a `src/shared-v2/`-only deviation from `src/shared/`'s always-
unconditional originals, and now `true` only when NONE of three conditions hold: scrolled away from
the bottom, an active search query, or a manual (non-collapsed) text selection in the target — the
last one exists so Ctrl+A/Ctrl+C on a still-streaming panel isn't wiped out by the next incoming
line. `appendLogPanelLine()`'s own 100,000-character trim also defers to a much higher ceiling
(`LOG_PANEL_PAUSED_MAX_CHARS`) while paused — trimming shifts every character after the cut, which
drifts whatever's currently revealed even with `scrollTop` itself preserved; see `MEMORY.md`. The
match gutter's per-tick position is a cheap proportional approximation EXCEPT the current match's
own tick, which reuses the same accurate line-wrap-aware offset the reveal itself computed, and
every tick is clickable (jumps to that match). `notifyContentChanged()` (called on every appended
line to keep an active search's match list/gutter in sync) is throttled to at most once per 500ms —
a real user report traced a browser slowdown/crash while searching a busy panel to this recompute's
O(buffer size) cost compounding against the raised paused-ceiling above at a high append rate, not
to the ceiling itself leaking. **`appendLogPanelLine()` never reads or assigns `el.value`** — it
appends and trims through `setRangeText()` in-place splices, keeping its own per-panel character
accounting (self-healing against `el.textLength` whenever something else writes the element) so the
trim boundary needs no buffer scan. Rebuilding `value` on every append was the actual source of
panel memory churn (a full copy of up to the paused ceiling, per appended line, at video frame
rate); the earlier cap/throttle/hysteresis fixes only changed how often the *trim* ran. Lines go to
the log archive on APPEND, not on trim (a numeric trim has no trimmed-off text), so archive search
results are de-duplicated against live matches. Both ceilings are user-settable (⚙️ → "Keep in
panel"/"Keep while paused"). `#result` — which `socket.ts` writes directly and which previously had
NO ceiling at all — now goes through this path too: `debugPanels.ts`'s `installDiscoveryLogHooks()`
replaces the page's `socket.logStatus` and wraps `socket.displayResult` (SRS FR-12.10, which also
added the Discovery panel's Use/Clear/Beautify and the RTSP panel's Clear), with the old
`discover`-event trim kept only as a backstop. When
changing this path, note `setRangeText()`'s verified properties (ignores `maxlength`, fires no
`input`, `'preserve'` keeps selections) and that appended chunks containing `\r\n` are collapsed to
`\n` by the element, so inserted length must be re-read from `textLength`, never assumed; see
`MEMORY.md`. Read
[`docs/textarea-search-component/`](textarea-search-component/) (MRD/PRD/SRS/DESIGN/TC) before
changing its matching/highlight/scroll behavior, or before adding it to a fifth panel.

## Log archive, settings dashboard and page header

Content trimmed off any of the four log panels is preserved to a real file on disk instead of
discarded, once the user connects a shared folder via that panel's "💾 Save to file" button
(`src/component/log-archive/`'s `mountLogArchive()`, File System Access API's
`showDirectoryPicker()`) — one file per panel inside that folder, rotating at a configurable size
threshold with configurable retention, fully searchable (wired into `textarea-search.ts`'s search
bar via `onSearchArchive`). The rotation threshold/retention count live in
`src/component/settings-dashboard/` (`#app_header`'s ⚙️ button → `#settings_modal`,
`localStorage`-backed) — **not** `manifest.json`/`.env`, both of which were requested first and
don't actually reach this browser-side code in either dist target (see
`docs/settings-dashboard-component/MRD.md`). Read
[`docs/log-archive-component/`](log-archive-component/) and
[`docs/settings-dashboard-component/`](settings-dashboard-component/) (each MRD/PRD/SRS/
DESIGN/TC) before changing either. `#app_header` sits OUTSIDE `#container` deliberately — never
add page chrome inside `#video-panel`, whose size `dynamicLayout.ts` locks to exactly the video
element's own dimensions (fixing a previously real layout bug); see that file's own comments.
Being a sibling alone wasn't enough, though — `window.css`'s `body` is now a column flex container
so the header's own height is budgeted out of `body`'s fixed 100% height, or `#container` silently
overflows it and gets clipped (not scrolled) by `overflow: hidden`; see `MEMORY.md`. Any FUTURE
new `body`-level sibling needs the same check.

## Playback timeline

The Playback recording timeline (`#timeline` in `window.html`, `updateTimeline()` in
`src/shared-v2/modules/playback.ts`) is a hand-rolled widget mounted via
`src/component/event-timeline/`'s `mountEventTimeline()` — a collapsible "ALL EVENTS" overview/
zoom-scrubber row plus one detail row per distinct Rule#, no charting library, replacing the
vendored `vis` package's `vis.Timeline` used here previously. Read
[`docs/event-timeline-component/`](event-timeline-component/) (MRD/PRD/SRS/DESIGN/TC) before
changing its zoom/pan/row/coloring behavior. Star Topology uses
`vis-network` (`docs/star-topology/`).

## Page source and build

`src/shared-v2/` is the web page (`window.html`, `window.ts`, `modules/`), written from a full SDD spec —
read [`docs/window-ui/`](window-ui/) (MRD/PRD/SRS/DESIGN/TC) before touching it; the
[`window-ui`](../.claude/skills/window-ui/SKILL.md) skill has the full before/after checklist.
Sourcemaps are always on, so the browser debugger steps through `src/shared-v2/modules/*.ts`;
`build:shared-v2:dev` also skips minification. `scripts/build.js`'s `buildWebPage()` builds it once and
copies it into both outputs.

## Playwright page suite

`tests/window-ui-equivalence/` (Playwright, `npm run test:equivalence`, needs `npm run build` first)
checks the page with fixed expectations, backed by `tools/mock-sunapi-server/` (canned SUNAPI responses)
and `tools/equivalence-test-server/` (serves the page + a fixture WS `/discover` feed). It used to
compare the page with the original one, hence the name. It drives the nodejs runtime only
(`IS_EXTENSION=false`); the extension-only paths (native host, certificate bypass, `chrome.*` APIs, web
demo bridge) are covered by `tests/extension/`. See `docs/window-ui/TC.md`.

## Log dock

The four log panels (Debug Information/Discovery/RTSP/ONVIF Information) are no longer in
`#control-panel`: they sit under the video in `#log_dock`, inside a `#stage` wrapper that now carries
the row-mode split (`src/shared-v2/modules/logDock.ts` + `split-layout.css`, SRS FR-2.8). They are
still the same four `<details>` with the same ids, grouped by `name="log-dock"` (one open at a time)
and laid out so every `<summary>` stays visible as a tab — keep it that way: TC-23 and the log-archive
tests click those summaries directly. Read `docs/window-ui/DESIGN.md` "FR-2.8: Log dock" before
changing the dock, `#stage`, or how the video is fitted into `#video-panel` in row mode.

## Control panel

`src/shared-v2/`'s Control panel is a connection card (`#device`, Connect/Disconnect + a status line
naming the failure reason), a device summary card, and Video/Audio/Tools/Advanced tabs
(`src/shared-v2/modules/connectionPanel.ts` + `css/control-panel.css`, SRS FR-4.12). Every control kept
its id; only its place moved, so a Playwright test that clicks a control on a non-default tab must open
that tab first (`#control_tab_<name>_button`) — e.g. the SUNAPI switch is on Advanced, SIP/Talk on
Audio. Connect drives the existing SUNAPI switch + `play()`; it is not a second connection path.
The discovery table's row Connect/web buttons draw their glyphs with CSS so row `textContent` still
matches the legacy page (TC-4). Read `docs/window-ui/DESIGN.md` "FR-4.12" before changing any of it.

## ONVIF event toasts

ONVIF events (`tt:Event` notifications in the player's `meta` stream) also pop a short toast over the
video (`src/shared-v2/modules/onvifEvents.ts` parsing/edge tracking + `onvifEventToast.ts`, via
`src/component/toast/`'s `mountToastStack()`), independent of the ONVIF Information panel's "Use"
checkbox and configured in the ⚙️ dashboard. Only on/off *edges* pop (never `Initialized`, never a
repeated `true`, 5 s cooldown per key) — read `docs/window-ui/SRS.md` FR-12.9 and
[`docs/toast-component/`](toast-component/) (MRD/PRD/SRS/DESIGN/TC) before changing the
filtering or the toast stack; the stack is `position: fixed` on `<body>`, never inside `#video-panel`.

## Local WebSocket discovery server

The native host can also serve discovery results on an opt-in `ws://127.0.0.1:<port>/discover`
(default 47711, off by default, ⚙️ "Local WebSocket discovery server", extension only), **in parallel
with** `background.ts`'s `externally_connectable` channels, which are unchanged. `background.ts` drives it
from `chrome.storage.local['localDiscoveryServer']` by wrapping `socket.onHostMessage`/
`onHostDisconnect`/`start`/`stop` (`socket.ts` untouched). Read
[`docs/local-ws-discovery-server/`](local-ws-discovery-server/) (MRD/PRD/SRS/DESIGN/TC) before
changing its access checks (Origin allowlist / token / loopback `Host`) or the host's
`discoveryServer*` messages.

## Player events

**`<rtsp-over-websocket>` keeps only ONE listener per event type** (the package overrides
`addEventListener`; extra listeners are silently dropped, and `currentTarget` is never set). In
`src/shared-v2/`, never call `element.addEventListener` for a player event outside `playerEvents.ts`:
subscribe via `modules/playerEventHub.ts`'s `subscribePlayerEvent()` and use `event.target`. The
package's own `div#loader` is disabled (`loading = false`); `modules/streamLoader.ts` shows a stall
overlay only while playing without video — read `docs/window-ui/SRS.md` FR-6.15 before changing it.

With the channel grid several players are connected to the page. `playerEvents.ts`'s `ofSelected()` lets only the selected one
reach the shared controls; a `subscribePlayerEvent()` handler gets the events of all of them and has to compare `event.target`.

## Channel grid

**Several channels** shows the channels of the connected camera in `#video-panel` (`src/shared-v2/modules/channelGrid.ts`, SRS FR-5.5,
`docs/window-ui/DESIGN.md` "FR-5.5: Channel grid"). `state.getSelectedPlayer()` is then a player of the grid, and it can go away:
do not keep it across a change of the connection. A stream starts and stops through `videoControl.ts`'s `play()` / `onStopClick()`,
never `player.play()`: a refused login must not be repeated. Never move a player in the document; it stops. `player.ismute` throws for a
stream without audio: use `audio.ts`'s `hasSound()`. Never move a tile for its place either: `fillPage()` uses CSS `order`. The 2×2 view of the discovery list (FR-2.18) is separate: its players are not
connected to the page's controls.

## Video analysis

Boxes and counts in the video, extension only (`modules/analysis/`): read [`docs/video-analysis/`](video-analysis/) first. The worker, its
WebAssembly file and the model are built by `scripts/build.js` into `analysis/` of the extension. No picture may be saved or sent.
People are compared between cameras only with the switch of FR-10 on. What it knows stays in memory (`people.ts`): never give it to storage, rules, the history or MCP.

## Questions about the cameras

The panel **Ask about the cameras**, extension only (`modules/agent/`, native host `agentProgram.ts`): read [`docs/ai-requests/`](ai-requests/) first.
No message to the native host may name a program to start. No picture may go to a service before the user allowed it for that service, and no key may be stored or logged. Test services only with a stand-in on 127.0.0.1.

## Recording

MP4 files or MPEG-DASH folders of the live video or a range of Playback, extension only (`modules/recording/`, native host `recordingFiles.ts`): read [`docs/recording/`](recording/) first.
It also records the cameras of the multi-camera view (`multiViewRecording.ts`). The native host may only write new files that it opened itself, and delete only what its own list names (DESIGN "Which files may be deleted"). Sound stays off at first.
The list of recordings (`recordingsDialog.ts`) plays over HTTP from `recordingLibrary.ts`: read DESIGN "Playing large files" before changing what it gives out.

## Event alerts

Desktop notifications of camera events without the window, extension only (`eventAlertSettings.ts`, `background.ts`, native host `eventWatch.ts`): read [`docs/event-alerts/`](event-alerts/) first.
A refused account must never be tried again: the camera locks after some attempts.
The same watch feeds the webhook (`webhookSettings.ts`, window-ui SRS FR-12.18), so it can run while the notifications are off.

## Time-lapse

Pictures at set intervals without the window, and a video of them, extension only (`modules/timeLapse/`, `background.ts`, native host `timeLapse.ts`): read [`docs/time-lapse/`](time-lapse/) first.
A refused account must never be tried again, as for event alerts: both go through `cameraSession.ts`. Nothing deletes the pictures.

## Changing settings of devices

Every change of a device's setting goes through `settingsChange.ts` and `settingsDialog.ts`, as in `videoSettingDialog.ts` (SRS FR-2.24 to FR-2.26, FR-2.29): the present and the new setting of each device, a tick
that any edit takes away, one request per device, one device after the other, and a look at the result. Test with a stand-in only; never change a real device.

## Fisheye dewarp

Fisheye cameras (`attributes.cgi` `Image/Support/FisheyeLens`) get a **Dewarp** group in the player's
right-click menu (9 layouts) — drawn by the player package (`FisheyeDewarpView`), not this repo. The page
(`src/shared-v2/modules/fisheyeDewarp.ts`, FR-6.14) only sets the player's `fisheye` lens; SUNAPI exposes
no FOV/projection, so it comes from `fisheyeLens.ts`'s verified-only model table — read
`docs/window-ui/SRS.md` FR-6.14 and `MEMORY.md` before changing it.

## Translations

`src/shared-v2/`'s header, toolbar, connection card, device summary, discovery list, Control tabs,
playback timeline, calendar, event history, saved devices, bookmarks, log panel controls, message dialogs and the whole ⚙️ Settings dialog are translated (20 languages, ⚙️ → Language, default Auto = browser language) by
`src/component/i18n/` — page-side string tables, not `chrome.i18n`. New user-facing text in those
areas needs a key in `messages/en.ts` (and every other table, or the build fails); markup uses
`data-i18n*` on leaf elements only, code uses `t()`/`translateElement()`,
message dialogs `modals.ts`'s `showMessage()`/`showError()`. `en.ts` must keep the exact
English text, and `playwright.config.ts` pins `locale: 'en-US'` for the equivalence suite. Read
[`docs/i18n-component/`](i18n-component/) (MRD/PRD/SRS/DESIGN/TC) before changing it.

## Playback calendar

Playback + SUNAPI On shows a Calendar-driven search flow (Language/Rule pickers feeding
`eventrules.cgi`, a month calendar highlighting days with recordings, day-click → automatic
Overlapped Id/Timeline search) instead of the manual date-range flow. Read
[`docs/window-ui/SRS.md`](window-ui/SRS.md)'s FR-7.8 and
[`docs/calendar-component/`](calendar-component/) (MRD/PRD/SRS/DESIGN/TC, the new
`src/component/calendar/` this uses) before touching `src/shared-v2/modules/playbackCalendar.ts`
or the old manual-flow `#playback_control` panel it sits alongside.
