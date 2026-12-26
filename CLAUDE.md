# CLAUDE.md

Guidance for Claude Code (or any agent) working in this repository.

## What this is

WiseNet/Hanwha Chrome IP Installer — a Chrome extension (`dist/chrome-extension/`, "Load
unpacked") for discovering and viewing Wisenet cameras/NVRs, plus a standalone Node.js UDP
discovery package (`dist/nodejs/`, `wisenet-udp-discovery` on npm). Both consumers share the
same SUNAPI wire-format implementation (`src/sunapi/`) and, since the dual-target UI change, the
same web front end (`src/shared-v2/`, with `src/common/`; `src/shared/` is the old page, kept only as a
test baseline) — see
[docs/architecture.md](docs/architecture.md) for the full write-up before touching either.

TypeScript sources live under `src/`; `dist/` and `build/` are generated/gitignored — always
rebuild after pulling.

## Build & run

```bash
npm install
npm run build              # both dist/chrome-extension/ and dist/nodejs/, THEN chains build:shared-v2 below --
                            # a plain `npm run build` already produces the real shipped output
npm run build:no-shared-v2 # same as npm run build, minus the build:shared-v2 chain -- src/shared/'s own
                            # output, unmasked; use this (not plain `npm run build`) to verify a src/shared/-
                            # only change in isolation, since build:shared-v2 would otherwise immediately
                            # overwrite it -- see the shared-window skill's own "Caveat"
npm run build:extension    # just the extension side (background.ts + shared window.ts/socket.ts + Vite bundle)
npm run build:node         # just tsc -p tsconfig.node.json
npm run build:shared-v2    # builds src/shared-v2/ to dist/shared-v2-preview/, and (if dist/chrome-extension/ or
                            # dist/nodejs/examples/public/ already exist) also overwrites their window.html/
                            # window.js/scripts/socket.js/css/calendar.css/css/event-timeline.css/
                            # css/split-layout.css/css/textarea-search.css with it --
                            # must run AFTER a dist/chrome-extension//dist/nodejs/ assemble to have anything to
                            # overwrite; `npm run build` already does this automatically (see above) -- run this
                            # on its own only when iterating on src/shared-v2/ alone, to skip redoing the
                            # (slower) full build every time. Does NOT re-copy external-lib/ (including the
                            # vendored @melchi45/rtsp-over-websocket player bundle) or the shared css/switch.css
                            # /window.css/table.css/disclosure.css/modal.css -- those are only refreshed by a
                            # full assemble (`npm run build:no-shared-v2` or plain `npm run build`). A
                            # rtsp-over-websocket-only change needs that full assemble FIRST (to pick up the new
                            # node_modules/@melchi45/rtsp-over-websocket/dist/player/*.js), THEN build:shared-v2
                            # again on top of it (to restore src/shared-v2/'s own window.js, which the full
                            # assemble alone would leave on the old src/shared/ build) -- see MEMORY.md
npm run build:shared-v2:dev # same as build:shared-v2, unminified (vite build --mode development) --
                            # for browser debugging; sourcemaps are on for both, see below
npm run start               # builds dist/nodejs/, then dist/shared-v2-preview/ (overwriting dist/nodejs/'s shared
                             # web assets per the above), then runs the example server (http://localhost:8080/)
npm run clean               # removes dist/ and build/
npm run test:unit           # builds dist/nodejs/ + build/node/, then node:test over tests/sunapi/ and tests/unit/
                            # (SUNAPI wire format, SIP call status channel, native-host WS Digest proxy) --
                            # run by CI (.github/workflows/ci.yml) and release.yml
npm run test:native-host    # install script -> host started from its manifest -> uninstall script, on this OS
                            # -- needs `npm run build` first; on Windows it runs in CI only (real registry)
npm run test:equivalence    # Playwright tests/window-ui-equivalence/ -- needs `npm run build` first
npm run test:extension      # Playwright tests/extension/: the built extension + real native host + fake camera,
                            # headless Chromium, Linux only -- needs `npm run build` first
```

`.github/workflows/pages.yml` publishes `dist/nodejs/examples/public/` to GitHub Pages on every push
to main, built with `WISENET_STATIC_DEMO=1` (header banner, SRS FR-1.5). It's a static UI demo only:
no `/discover`/`/settings` server behind it, and https:// can't reach http:// cameras. Needs the
repo's Pages source set to "GitHub Actions". If the Wisenet extension is installed, that page lists the
devices it discovers (SRS FR-1.6, `extensionBridge.ts` ↔ `background.ts` `onConnectExternal`, origin-
checked) — device list and discovery only; see `docs/architecture.md`'s "Web pages" section.

Load `dist/chrome-extension/` unpacked in `chrome://extensions` (Developer mode) to run the
extension. The native messaging host (`native-host/`) needs a one-time install per-machine —
see [`src/chrome-extension/native-host/README.md`](src/chrome-extension/native-host/README.md).

## Environment gotchas

- **WSL/DrvFs file locking**: if this repo lives on a `/mnt/<drive>/...` mount, real-time
  antivirus (e.g. Windows Defender) transiently locks files as they're written/deleted,
  surfacing as `ENOENT`/`EACCES`/`ENOTEMPTY` on operations that are actually fine a moment
  later. `scripts/build.js`'s `retryOnTransientFsError` rides this out with backoff — if you
  see one of these errors from a *different* script, the same retry pattern is the fix, not a
  real bug.
  If `retryOnTransientFsError` exhausts all its retries (`rm -rf dist/chrome-extension` failing
  with `EBUSY`/`ENOTEMPTY`/"Permission denied" on `native-host/` specifically, repeatedly, not
  just once), that's *not* the transient antivirus case above — it means something on the Windows
  side is actively holding that folder open, almost always Edge/Chrome still running with the
  extension loaded (a spawned native-host `node.exe` can also hold it, though in practice the
  browser itself was the culprit every time this came up). Fully closing the browser (not just its
  windows — check `Get-Process msedge`/`Get-Process chrome` in PowerShell come back empty) clears
  it; killing an individual lingering `node.exe` from `Get-CimInstance Win32_Process -Filter
  "Name = 'node.exe'"` is the lower-friction alternative when you don't want to lose other browser
  state. `npm run build:extension` alone (skips the `dist/` clean+assemble step) still works for
  verifying the TypeScript/Vite side compiles while the lock is in place.
  **A build that fails this way leaves `dist/chrome-extension/` half-deleted** (seen: only
  `background.js` and an empty `native-host/` left) and the browser keeps running the extension
  from it: no `manifest.json`/`window.html`, and the native host's `.bat` has no
  `wisenet-udp-host.js` to run, so the host exits at once. Symptoms: no host process, and the ⚙️
  Local WebSocket discovery server stuck on "Waiting for the native host". Check the build log
  (not just its exit code) and `ls dist/chrome-extension/native-host/` after building with the
  browser open, then reload the extension in `edge://extensions`/`chrome://extensions`.
- **Switching between WSL bash and native Windows `npm install` breaks the other side's native
  binaries**: this repo's `node_modules` sits on the same `/mnt/<drive>` (WSL) / `<drive>:\` (native
  Windows) folder either environment can run `npm install` from, and Vite's `rollup`/`esbuild`
  dependencies only keep the *current* platform's optional native binary
  (`@rollup/rollup-<platform>-*`, `@esbuild/<platform>-*`) in `node_modules` after an install —
  `package-lock.json` still lists every platform's variant, but only one is actually unpacked to
  disk. Running an install from the other environment (e.g. a native Windows `npm run start` after
  a WSL `npm install`, or vice versa) surfaces as `npm run build`/`npm run start` immediately
  crashing with `Error: Cannot find module '@rollup/rollup-linux-x64-gnu'` (or a `win32-x64`/`-musl`
  equivalent), citing npm's own known optional-dependency bug
  (github.com/npm/cli/issues/4828) and suggesting a full `node_modules`+`package-lock.json` wipe —
  that's overkill here. A plain `npm install` (no flags, no wipe) from whichever side just failed is
  enough: npm adds that platform's missing binary packages alongside the other side's already-
  installed ones without touching `package.json`/`package-lock.json` (both already declare every
  platform as an optional dependency) — confirmed via `git diff` showing zero change to either file
  after the fix. A transient `cp: cannot create regular file .../assets/...` / `ENOENT` on
  `dist/shared-v2-preview/window.html` can also show up on the *first* build immediately after such
  a cross-platform reinstall while `retryOnTransientFsError` exhausts its retries — this is the same
  DrvFs/antivirus transient-lock class as the entry below (nothing was actually broken), and a
  second plain `npm run build` right after succeeds cleanly.
- **WSL2 can't reach real UDP-broadcast devices**: run discovery-testing tools (native host,
  `npm run start`) from a real Windows process, not inside WSL bash — WSL2's virtual/NAT
  network isn't on the same broadcast domain as your physical LAN, so `dgram`/native UDP either
  finds nothing or fails to bind at all, with no useful error either way. See `README.md`'s
  networking note for the full explanation.
- **`src/shared/` changes affect both `dist/` outputs** — `npm run build` builds both; don't
  assume a fix verified only against the extension (or only against the example server) is done.
  See `docs/architecture.md`'s own closing note.
- **`npm install` fails with `EALLOWREMOTE` on a fresh clone**: `@melchi45/rtsp-over-websocket`
  is a private GitHub Packages dependency — resolving it needs a `.npmrc` with
  `@melchi45:registry=https://npm.pkg.github.com` plus an authenticated token
  (`read:packages` scope), which isn't checked into the repo (see `.gitignore`). Run
  `node scripts/setup-github-packages-auth.js <PAT>` once per machine before `npm install`.
  Without that `.npmrc`, npm 11+'s `allow-remote: none` default blocks the tarball fetch because
  the resolved download host (`npm.pkg.github.com`) doesn't match the *unconfigured* default
  registry (`registry.npmjs.org`) — the fix is the `.npmrc`, not disabling `allow-remote`.
- **Self-signed camera certificate → `net::ERR_CERT_AUTHORITY_INVALID`**: Chrome blocks the SUNAPI
  HTTPS request at the browser level before any extension code sees it — this is a browser TLS
  trust decision, not something `host_permissions`/`manifest.json` can override. The safe fix is
  opening the camera's URL in a tab once and accepting the certificate exception; the extension
  also has an opt-in "Bypass Untrusted Certificate (Native Host)" checkbox that avoids that manual
  step via the native messaging host — see
  [docs/native-https-proxy/](docs/native-https-proxy/) (PRD/MRD/SRS/DESIGN/TC) for the full spec
  before touching `src/common/scripts/nativeSunapiClient.ts` or
  `native-host/wisenet-udp-host.ts`'s `httpRequest` command.

## Conventions

- This codebase has Korean comments throughout `window.ts` and elsewhere — that's expected and
  fine to keep/add to; there's no English-only rule here.
- `dist/` and `build/` are pure build output — don't hand-edit anything there.
- Prefer small, targeted edits — `window.ts` in particular is large (~3,000 lines) and has
  latent quirks from its jQuery-era history (see `MEMORY.md`); check whether a comment nearby
  explains *why* something looks odd before "fixing" it.
- See [`MEMORY.md`](MEMORY.md) for non-obvious past decisions and bugs found/fixed in this repo. It is
  the index; the entries are in `docs/memory/<area>.md`. A new entry goes at the end of its area's file
  **and** into the index (`npm run test:unit` checks that they match).
- **Every `src/shared/` change updates `docs/architecture.md` in the same change, not just the
  first change of a session.** This applies per-edit, not per-conversation — a session that
  touches `window.ts`/`window.html`/`window.css` five separate times needs `docs/architecture.md`
  (and a `MEMORY.md` entry, for anything non-obvious) updated five times, not once at the start
  and then treated as covered for the rest. Do not report a `src/shared/` change as finished
  without having done this for that specific change — see the `shared-window` skill for the full
  checklist.
- The discovery result panel has a Table/Star Topology toggle with a Group by selector
  (`#discovery_view_type`/`#discovery_topology_group_by` in `window.html`,
  `renderDiscoveryTopology()` in `window.ts`) — read
  [`docs/star-topology/`](docs/star-topology/) (MRD/PRD/SRS/DESIGN/TC) before changing
  grouping, search-filter, or `vis.Network` interaction behavior there; `docs/architecture.md`'s
  "Discovery result views" section is only a brief pointer to it, same as for
  `docs/native-https-proxy/`.
- Every switch/toggle-looking control in `window.html` (dark mode, HTTP/HTTPS, Live/Playback, the
  Playback 1 Day/3 Month range, SUNAPI On/Off) is mounted through `src/component/switch/`'s
  `mountSwitch()`, not hand-rolled markup — read [`docs/switch-component/`](docs/switch-component/)
  (MRD/PRD/SRS/DESIGN/TC) before adding a new switch or changing an existing one's variant/options/
  CSS.
- The three collapsible log panels (Debug Information, Discovery, RTSP) are built on native
  `<details>`/`<summary>` via `src/component/disclosure/`'s `mountDisclosure()`, not a hand-rolled
  `aria-expanded` widget — read [`docs/disclosure-component/`](docs/disclosure-component/)
  (MRD/PRD/SRS/DESIGN/TC) before adding a new collapsible panel or a new header control to an
  existing one.
- Each of `src/shared-v2/`'s four log panels (Debug Information/Discovery/RTSP/ONVIF Information)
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
  [`docs/textarea-search-component/`](docs/textarea-search-component/) (MRD/PRD/SRS/DESIGN/TC) before
  changing its matching/highlight/scroll behavior, or before adding it to a fifth panel.
- Content trimmed off any of the four log panels is preserved to a real file on disk instead of
  discarded, once the user connects a shared folder via that panel's "💾 Save to file" button
  (`src/component/log-archive/`'s `mountLogArchive()`, File System Access API's
  `showDirectoryPicker()`) — one file per panel inside that folder, rotating at a configurable size
  threshold with configurable retention, fully searchable (wired into `textarea-search.ts`'s search
  bar via `onSearchArchive`). The rotation threshold/retention count live in
  `src/component/settings-dashboard/` (`#app_header`'s ⚙️ button → `#settings_modal`,
  `localStorage`-backed) — **not** `manifest.json`/`.env`, both of which were requested first and
  don't actually reach this browser-side code in either dist target (see
  `docs/settings-dashboard-component/MRD.md`). Read
  [`docs/log-archive-component/`](docs/log-archive-component/) and
  [`docs/settings-dashboard-component/`](docs/settings-dashboard-component/) (each MRD/PRD/SRS/
  DESIGN/TC) before changing either. `#app_header` sits OUTSIDE `#container` deliberately — never
  add page chrome inside `#video-panel`, whose size `dynamicLayout.ts` locks to exactly the video
  element's own dimensions (fixing a previously real layout bug); see that file's own comments.
  Being a sibling alone wasn't enough, though — `window.css`'s `body` is now a column flex container
  so the header's own height is budgeted out of `body`'s fixed 100% height, or `#container` silently
  overflows it and gets clipped (not scrolled) by `overflow: hidden`; see `MEMORY.md`. Any FUTURE
  new `body`-level sibling needs the same check.
- The Playback recording timeline (`#timeline` in `window.html`, `updateTimeline()` in
  `src/shared-v2/modules/playback.ts`) is a hand-rolled widget mounted via
  `src/component/event-timeline/`'s `mountEventTimeline()` — a collapsible "ALL EVENTS" overview/
  zoom-scrubber row plus one detail row per distinct Rule#, no charting library, replacing the
  vendored `vis` package's `vis.Timeline` used here previously. Read
  [`docs/event-timeline-component/`](docs/event-timeline-component/) (MRD/PRD/SRS/DESIGN/TC) before
  changing its zoom/pan/row/coloring behavior. Star Topology uses
  `vis-network` (`docs/star-topology/`); `vis` and `moment` remain only for `src/shared/`.
- `src/common/` holds what both pages use: `scripts/` (`socket.ts`, the native host's SUNAPI and WebSocket
  clients, `legacy-globals-bridge.js`, `player-extension-ids.json`), `css/` (`window`, `table`, `modal`) and
  `types/`. A change there ships, unlike one in `src/shared/`, and needs `docs/architecture.md` updated too.
- `src/shared-v2/` is a from-scratch, independently-written reimplementation of `src/shared/`'s
  `window.html`/`window.ts`, built directly from a full SDD spec — read
  [`docs/window-ui/`](docs/window-ui/) (MRD/PRD/SRS/DESIGN/TC) before touching it; the
  [`window-ui`](.claude/skills/window-ui/SKILL.md) skill (mirroring `src/shared/`'s
  `shared-window` skill) has the full before/after checklist. `src/shared-v2/vite.config.ts` sets
  `sourcemap: true` unconditionally, so `npm run build:shared-v2`/`build:shared-v2:dev` both emit
  a `window.js.map` — the browser debugger steps through the original `src/shared-v2/modules/*.ts`
  either way; `build:shared-v2:dev` additionally skips minification (`--mode development`) for
  fully readable output, same pattern as `@melchi45/rtsp-over-websocket`'s own
  `build:player`/`build:player:dev`. `src/shared/`
  itself is untouched (still a separate source tree — `build:shared-v2` still has its own build
  target, `src/shared-v2/tsconfig.window.json`/`vite.config.ts`), but its **build output is no
  longer isolated**: plain `npm run build` now chains `build:shared-v2` as its own last step
  (`node scripts/build.js && node scripts/build.js shared-v2` — this was requested directly by the
  user, since forgetting the second command otherwise silently ships the old `src/shared/` UI), so
  `dist/chrome-extension/`'s and `dist/nodejs/examples/public/`'s `window.html`/`window.js`/
  `window.js.map`/`scripts/socket.js` (and `css/calendar.css`/`css/event-timeline.css`) end up
  overwritten with the `src/shared-v2/` build automatically — see `scripts/build.js`'s
  `buildSharedV2()` and `docs/window-ui/MRD.md`'s History (this reverses that doc's original
  "parallel, not in-place" call, per explicit user instruction). Running `npm run build:shared-v2`
  again by hand afterward (e.g. while iterating on `src/shared-v2/` alone, to skip redoing the
  slower full build each time) still works the same way it always did — it's just no longer
  *required* as a second manual step after a plain `npm run build`. `npm run start` still chains
  its own node-only build + `build:shared-v2` independently (`node scripts/build.js node && node
  scripts/build.js shared-v2`), unaffected by this. A standalone `npm run build:shared-v2` (no prior
  `npm run build`) still just produces the side, non-shipping `dist/shared-v2-preview/` alone,
  unharmed. Verified against the original for functional equivalence by `tests/window-ui-equivalence/`
  (Playwright; run `npx playwright test`, needs `npm run build` first — the old side is
  `dist/legacy-preview/`, a copy of the untouched `src/shared/` page that `scripts/build.js` keeps aside,
  because `dist/nodejs/examples/public/` itself holds the `src/shared-v2/` page after `npm run build`), backed by
  `tools/mock-sunapi-server/`
  (canned SUNAPI responses) and `tools/equivalence-test-server/` (serves either page + a fixture WS
  `/discover` feed). A handful of intentional, documented deviations from the original's behavior
  exist (e.g. two real legacy crash bugs are *not* reproduced) — see `docs/window-ui/DESIGN.md`'s
  "Deviations from legacy behavior" and the corresponding test cases in
  `docs/window-ui/TC.md`/`tests/window-ui-equivalence/` before assuming a mismatch is a new bug
  rather than a known, asserted-on-purpose asymmetry. That suite only drives the nodejs runtime
  target (`IS_EXTENSION=false`); the extension-only paths (native host, certificate bypass, `chrome.*`
  APIs, web demo bridge) are covered by `tests/extension/` (`docs/window-ui/TC.md` "Extension target").
- The four log panels (Debug Information/Discovery/RTSP/ONVIF Information) are no longer in
  `#control-panel`: they sit under the video in `#log_dock`, inside a `#stage` wrapper that now carries
  the row-mode split (`src/shared-v2/modules/logDock.ts` + `split-layout.css`, SRS FR-2.8). They are
  still the same four `<details>` with the same ids, grouped by `name="log-dock"` (one open at a time)
  and laid out so every `<summary>` stays visible as a tab — keep it that way: TC-23 and the log-archive
  tests click those summaries directly. Read `docs/window-ui/DESIGN.md` "FR-2.8: Log dock" before
  changing the dock, `#stage`, or how the video is fitted into `#video-panel` in row mode.
- `src/shared-v2/`'s Control panel is a connection card (`#device`, Connect/Disconnect + a status line
  naming the failure reason), a device summary card, and Video/Audio/Tools/Advanced tabs
  (`src/shared-v2/modules/connectionPanel.ts` + `css/control-panel.css`, SRS FR-4.12). Every control kept
  its id; only its place moved, so a Playwright test that clicks a control on a non-default tab must open
  that tab first (`#control_tab_<name>_button`) — e.g. the SUNAPI switch is on Advanced, SIP/Talk on
  Audio. Connect drives the existing SUNAPI switch + `play()`; it is not a second connection path.
  The discovery table's row Connect/web buttons draw their glyphs with CSS so row `textContent` still
  matches the legacy page (TC-4). Read `docs/window-ui/DESIGN.md` "FR-4.12" before changing any of it.
- ONVIF events (`tt:Event` notifications in the player's `meta` stream) also pop a short toast over the
  video (`src/shared-v2/modules/onvifEvents.ts` parsing/edge tracking + `onvifEventToast.ts`, via
  `src/component/toast/`'s `mountToastStack()`), independent of the ONVIF Information panel's "Use"
  checkbox and configured in the ⚙️ dashboard. Only on/off *edges* pop (never `Initialized`, never a
  repeated `true`, 5 s cooldown per key) — read `docs/window-ui/SRS.md` FR-12.9 and
  [`docs/toast-component/`](docs/toast-component/) (MRD/PRD/SRS/DESIGN/TC) before changing the
  filtering or the toast stack; the stack is `position: fixed` on `<body>`, never inside `#video-panel`.
- The native host can also serve discovery results on an opt-in `ws://127.0.0.1:<port>/discover`
  (default 47711, off by default, ⚙️ "Local WebSocket discovery server", extension only), **in parallel
  with** `background.ts`'s `externally_connectable` channels, which are unchanged. `background.ts` drives it
  from `chrome.storage.local['localDiscoveryServer']` by wrapping `socket.onHostMessage`/
  `onHostDisconnect`/`start`/`stop` (`socket.ts` untouched). Read
  [`docs/local-ws-discovery-server/`](docs/local-ws-discovery-server/) (MRD/PRD/SRS/DESIGN/TC) before
  changing its access checks (Origin allowlist / token / loopback `Host`) or the host's
  `discoveryServer*` messages.
- **`<rtsp-over-websocket>` keeps only ONE listener per event type** (the package overrides
  `addEventListener`; extra listeners are silently dropped, and `currentTarget` is never set). In
  `src/shared-v2/`, never call `element.addEventListener` for a player event outside `playerEvents.ts`:
  subscribe via `modules/playerEventHub.ts`'s `subscribePlayerEvent()` and use `event.target`. The
  package's own `div#loader` is disabled (`loading = false`); `modules/streamLoader.ts` shows a stall
  overlay only while playing without video — read `docs/window-ui/SRS.md` FR-6.15 before changing it.
- Fisheye cameras (`attributes.cgi` `Image/Support/FisheyeLens`) get a **Dewarp** group in the player's
  right-click menu (9 layouts) — drawn by the player package (`FisheyeDewarpView`), not this repo. The page
  (`src/shared-v2/modules/fisheyeDewarp.ts`, FR-6.14) only sets the player's `fisheye` lens; SUNAPI exposes
  no FOV/projection, so it comes from `fisheyeLens.ts`'s verified-only model table — read
  `docs/window-ui/SRS.md` FR-6.14 and `MEMORY.md` before changing it.
- `src/shared-v2/`'s header, toolbar, connection card, device summary, discovery list, Control tabs,
  playback timeline, calendar, event history, saved devices, bookmarks, log panel controls, message dialogs and the whole ⚙️ Settings dialog are translated (20 languages, ⚙️ → Language, default Auto = browser language) by
  `src/component/i18n/` — page-side string tables, not `chrome.i18n`. New user-facing text in those
  areas needs a key in `messages/en.ts` (and every other table, or the build fails); markup uses
  `data-i18n*` on leaf elements only, code uses `t()`/`translateElement()`,
  message dialogs `modals.ts`'s `showMessage()`/`showError()`. `en.ts` must keep the exact
  English text, and `playwright.config.ts` pins `locale: 'en-US'` for the equivalence suite. Read
  [`docs/i18n-component/`](docs/i18n-component/) (MRD/PRD/SRS/DESIGN/TC) before changing it.
- Playback + SUNAPI On shows a Calendar-driven search flow (Language/Rule pickers feeding
  `eventrules.cgi`, a month calendar highlighting days with recordings, day-click → automatic
  Overlapped Id/Timeline search) instead of the manual date-range flow. This is `src/shared-v2/`-
  only in *source* (no equivalent code in `src/shared/`), but since `npm run build:shared-v2`
  overwrites the shipped `dist/` outputs (see above), it's what actually ships in
  `dist/chrome-extension/`/`dist/nodejs/` once that step has run. Read
  [`docs/window-ui/SRS.md`](docs/window-ui/SRS.md)'s FR-7.8 and
  [`docs/calendar-component/`](docs/calendar-component/) (MRD/PRD/SRS/DESIGN/TC, the new
  `src/component/calendar/` this uses) before touching `src/shared-v2/modules/playbackCalendar.ts`
  or the old manual-flow `#playback_control` panel it sits alongside.
