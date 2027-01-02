# Architecture: one web page, two consumers

| | |
|---|---|
| Title | Architecture: one web page, two consumers |
| Abstract | What's shared between the Chrome extension and the nodejs example server, the `socket.ts` transport abstraction, discovery result views, control panel data binding, and the reusable UI components (switch, disclosure). |
| Status | Implemented |
| Component | `src/common/`, `src/shared-v2/`, `src/component/` |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.0.2) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-08-12 | Youngho Kim | Initial commit: WiseNet/Hanwha Chrome IP Installer + Node.js UDP discovery package. |
| 1.1 | 2026-08-26 | Youngho Kim | Native-host proxy bypasses untrusted TLS certs for SUNAPI + video streaming. |
| 1.2 | 2026-08-26 | Youngho Kim | Fixed unhandled promise rejections in `socket.ts` + verbose discovery logging toggle. |
| 1.3 | 2026-08-27 | Youngho Kim | Discovery result Star Topology view with Group by + search filtering. |
| 1.4 | 2026-08-28 | Youngho Kim | Documented the switch/disclosure components and control panel data binding; added Title/Abstract/Author/Milestone/History metadata. |
| 1.5 | 2026-09-09 | Youngho Kim | Fixed `.field` (e.g. `#live_control`) not wrapping its own children when `#right_panel` is narrowed via `#drag`, only below the 768px viewport breakpoint. |
| 1.6 | 2026-09-15 | Youngho Kim | `legacy-globals-bridge.js` (shared by both `dist/` targets) now also bridges `XmlParser` (`@melchi45/rtsp-over-websocket`'s attribute-section parser) onto `window` — needed by `src/shared-v2/modules/device.ts`'s new per-channel `BoxTemperatureDetection` capability check (the player's own Temperature context-menu group, see `@melchi45/rtsp-over-websocket`'s `docs/player/10-onvif-metadata-overlay.md`). `src/shared/window.ts` itself has no equivalent consumer yet — this is a `src/shared-v2/`-only feature — but the bridge file is shared infrastructure, so the new global is available to both trees regardless. |
| 1.7 | 2026-09-15 | Youngho Kim | New `src/shared-v2/modules/earlyFireDetection.ts` drives `@melchi45/rtsp-over-websocket`'s Early Fire Detection context-menu group (`docs/player/10-onvif-metadata-overlay.md`'s REQ-PLY-121/124 in that package) — `device.ts` sets the player's `earlyFireDetection` capability flag from `attributes.cgi`'s per-channel `EarlyFireDetection` (same `Eventsource/Support/<N>` shape as `BoxTemperatureDetection`/`TemperatureDifference` above); `earlyFireDetection.ts` (wired from `playerEvents.ts`, same pattern as `sipCall.ts`) reacts to the player's own `earlyfiredetectionshow` event by fetching the rule catalog via `state.getSunapiManager()`'s new `getEarlyFireDetectionConfig()`/`getEarlyFireDetectionOptions()`, starting/stopping its 1s `action=check` poll (`startEarlyFireDetectionPolling()`), and forwarding results back into the player via `earlyFireDetectionRules`/`earlyFireDetectionReadings` properties — this element has no `eventsources.cgi` access of its own by design, same reasoning as the existing Temperature Difference rule-catalog fetch just above it in `device.ts`. `src/shared/window.ts` has no equivalent — `src/shared-v2/`-only, same as 1.6. |
| 1.8 | 2026-09-16 | Youngho Kim | `css/window.css`'s `html, body { height: 100% }` rule gained a real, user-reported bug once `src/shared-v2/`'s new `#app_header` (`docs/settings-dashboard-component/`) started rendering as a normal-flow sibling before `#container`: `body`'s fixed 100% height didn't account for the header's own height, so `#container` silently overflowed by that amount and got clipped (not scrolled) by the very next rule, `overflow: hidden` — permanently hiding the bottom of `#control-panel` (worst case: the last, "ONVIF Information" panel), reported with a screenshot. Fixed by making `body` a column flex container (`display: flex; flex-direction: column`) so `#app_header` (content-sized, `flex: 0 0 auto` in `settings-dashboard.css`) is budgeted out of the fixed height first, and `#container` (`flex: 1 1 auto; min-height: 0`, `split-layout.css`, overriding `window.css`'s own `position: absolute; height: 100%` for `src/shared-v2/`) shrinks to genuinely whatever space is left — see `docs/window-ui/DESIGN.md`'s "Why `#app_header` sits outside `#container`" and `MEMORY.md`. `src/shared/window.html` has no header at all and its own `#container` is still the original `position: absolute` rule, so `body`'s new flex layout is a no-op there — this is a `css/window.css` (`src/shared/`) file, but the bug/fix are both `src/shared-v2/`-only in effect. |
| 1.9 | 2026-12-15 | Youngho Kim | `background.ts` accepts `onConnectExternal` ports from `https://melchi45.github.io` (the GitHub Pages static demo, `src/shared-v2/` SRS FR-1.6): replays `socket.knownDevices`, then pushes each new result; `manifest.json` `externally_connectable.matches` lists that origin. See "Web pages: the GitHub Pages device-list bridge". |
| 1.10 | 2026-12-23 | Youngho Kim | The native host can also serve discovery results on an opt-in `ws://127.0.0.1:<port>/discover`, alongside `externally_connectable` (which is unchanged). `background.ts` drives it from `chrome.storage.local['localDiscoveryServer']` by wrapping `socket.onHostMessage`/`onHostDisconnect`/`start`/`stop`; `socket.ts` is unchanged. See "Local programs: the native host's WebSocket discovery server" and `docs/local-ws-discovery-server/`. |
| 1.11 | 2026-12-23 | Youngho Kim | The GitHub Pages demo falls back to the native host's local WebSocket discovery server when the extension can't be reached (window-ui FR-1.7). See "Web pages". |
| 1.12 | 2026-12-23 | Youngho Kim | `background.ts` can open the installer window when the browser starts (`chrome.runtime.onStartup`, opt-in `chrome.storage.local['openWindowOnStartup']`, window-ui SRS FR-12.12); see "Opening the window at browser startup". |
| 1.13 | 2026-12-26 | Youngho Kim | The files both pages use moved to `src/common/` (`scripts/`, `types/`, `css/window.css`, `css/table.css`, `css/modal.css`); `src/shared/` keeps only the old page (ROADMAP M1, step 1). `copySharedWebAssets()` copies both. Built JavaScript and HTML are unchanged. |
| 1.14 | 2026-12-26 | Youngho Kim | `src/shared/` (the original page) and `dist/legacy-preview/` are removed (ROADMAP M1, step 3); the page is built once by `buildWebPage()`. Text below that explains a `window.ts` behaviour was written for the original; `src/shared-v2/modules/` has the same behaviour unless `docs/window-ui/DESIGN.md` says otherwise. |
| 1.15 | 2026-12-26 | Youngho Kim | ESLint clean-up in `socket.ts`, `background.ts` and `cli.ts` (ROADMAP M5): unused code removed, no change in behavior. |
| 1.16 | 2026-12-27 | Youngho Kim | The extension's native host is one bundled file (`scripts/build.js`'s `bundleNativeHost()`, esbuild) with `src/sunapi/` and `ws` inside; `dist/chrome-extension/sunapi/` is gone. The release zip had no `ws`, so an installed host exited at once. |
| 1.17 | 2026-12-28 | Youngho Kim | The native host can also be one executable with Node.js inside (`scripts/build-native-host-exe.js`, ROADMAP D1). `release.yml`'s `windows-zip` job adds it to a second zip; the install scripts prefer it when present. |
| 1.18 | 2026-12-29 | Youngho Kim | `socket.ts`'s discovery result has `NoPassword` and `UnencryptedWeb` when the device sent an extended reply (nMode 12); absent means the device did not tell. |
| 1.19 | 2026-12-29 | Youngho Kim | Native host: new `tcpProbe` command (which TCP ports of a private address accept a connection), for SRS FR-2.16. |
| 1.20 | 2026-12-29 | Youngho Kim | `examples/server.ts` can POST added, gone and re-addressed devices to `WEBHOOK_URL` (`src/nodejs/deviceChanges.ts`, `webhook.ts`; ROADMAP F33). Off unless set. The CLI's `summarize()` moved to `src/nodejs/deviceSummary.ts`. |
| 1.21 | 2026-12-29 | Youngho Kim | The native host is an MCP server with `--mcp` (ROADMAP F37), also `wisenet-discover --mcp`: `src/nodejs/mcpServer.ts` and `mcpDevices.ts`. See "Local programs". |
| 1.22 | 2026-12-29 | Youngho Kim | `discoveryServerStarted` has `mcp: {command, args}`, kept by `background.ts` in `localDiscoveryServerStatus`, so ⚙️ Settings can copy ready MCP settings. |
| 1.23 | 2026-12-29 | Youngho Kim | The native host encrypts and decrypts device accounts (`accountVault.ts`, commands `accountEncrypt` and `accountDecrypt`; ROADMAP F11). See [`docs/saved-accounts/`](saved-accounts/DESIGN.md). |
| 1.24 | 2026-12-29 | Youngho Kim | The MCP server tells about changed devices (ROADMAP F39): `mcpWatch.ts` (one broadcast a minute, from the first request on), tool `list_changes`, `mcpEvents.ts` (MCP events extension). `deviceChanges.ts` also reports changed settings, so the example server's webhook gets `device.changed`. |
| 1.25 | 2026-12-29 | Youngho Kim | MCP tool `find_problems` (`src/nodejs/listProblems.ts`; the web page takes `DEFAULT_IP` from there). |
| 1.26 | 2026-12-29 | Youngho Kim | The native host writes the port and token of its local server to a file of the user (`src/nodejs/localServerFile.ts`), which the MCP server reads: no token in the AI app's settings. |
| 1.27 | 2026-12-29 | Youngho Kim | MCP over HTTP (ROADMAP F37, MCP-1): `native-host/mcpHttp.ts` answers `POST /mcp` on the local discovery server; `discoveryServerStarted` has `mcp.path`. See "Local programs". |
| 1.28 | 2026-12-29 | Youngho Kim | `discoveryServerStarted`'s `mcp` has `tokenFile`: ⚙️ Settings copies MCP settings without the token when the host wrote it to the file. |
| 1.29 | 2026-12-30 | Youngho Kim | MCP tool `test_connection` (ROADMAP F37, MCP-6): `src/nodejs/portTest.ts`, which the native host's `tcpProbe` command uses too. |
| 1.30 | 2026-12-30 | Youngho Kim | The MCP server compares with the devices of its last run (ROADMAP F39): `src/nodejs/lastDevices.ts`, file `last-devices.json` beside `local-server.json`. |
| 1.31 | 2026-12-30 | Youngho Kim | The native host watches for changed devices for the extension's desktop notifications (ROADMAP F39): commands `changeWatchStart` / `changeWatchStop`, message `deviceChange`; `background.ts` shows them. Permission `notifications`. |
| 1.32 | 2026-12-30 | Youngho Kim | MCP tool `list_device_checks` (MCP-3): `src/nodejs/deviceChecks.ts` keeps results of "Check devices" in `device-checks.json`; the native host writes it on `deviceChecksSave`, only with the setting on. |
| 1.33 | 2026-12-30 | Youngho Kim | New `src/common/scripts/sharedNativeHost.ts`: the cameras of a page share two native host processes instead of two each (ROADMAP M9). |
| 1.34 | 2026-12-30 | Youngho Kim | MCP tool `get_snapshot` (MCP-7): `src/nodejs/deviceSnapshots.ts` keeps pictures of "Check devices" in `snapshots/`, one file per device, for 24 hours; the native host writes them on `deviceSnapshotSave`. |
| 1.35 | 2026-12-31 | Youngho Kim | ONVIF WS-Discovery (ROADMAP F8): `src/nodejs/onvifDiscovery.ts` in the native host, commands `onvifStart` / `onvifStop`, message `onvifDevice`. `socket.ts` keeps the results in `knownOnvif`, not in `knownDevices`; the background answers `wisenet-request-known-devices` with both and sends new ones as `wisenet-onvif-result`. The web demo, the player extensions, the local server and MCP do not get them. |
| 1.36 | 2026-12-31 | Youngho Kim | Recording (ROADMAP F41): `recordingFiles.ts` in the native host, commands `recordingFolder`, `recordingOpen`, `recordingWrite`, `recordingClose`, answers `recordingDone` / `recordingError`. See [`docs/recording/`](recording/DESIGN.md). |
| 1.37 | 2026-12-31 | Youngho Kim | Recording as MPEG-DASH: commands `recordingOpenFolder`, `recordingWriteFile`, `recordingCloseFolder` in `recordingFiles.ts`. |
| 1.38 | 2026-12-31 | Youngho Kim | Recording: command `recordingCleanUp`, and the list of made recordings in the host's data folder. |
| 1.39 | 2026-12-31 | Youngho Kim | Evidence files: `recordingEvidence.ts` in the native host, command `recordingKey`, `details` in `recordingClose` and `recordingCloseFolder`. |
| 1.40 | 2026-12-31 | Youngho Kim | Recording: `isKept` in `recordingOpen` and `recordingOpenFolder`, for what is never deleted as an old recording. |
| 1.41 | 2026-12-31 | Youngho Kim | Event alerts with the window closed (ROADMAP F12, [`docs/event-alerts/`](event-alerts/DESIGN.md)): `eventWatch.ts` in the native host, command `eventWatchSet`, messages `cameraEvent` and `eventWatchState`; `background.ts` shows them. |
| 1.42 | 2027-01-01 | Youngho Kim | MCP tool `get_analysis` (ROADMAP F61): `src/nodejs/analysisResults.ts` keeps results of the video analysis in `analysis-results.json`; the native host writes it on `analysisSave` and deletes it on `analysisClear`, `mcpServer.ts` reads it. The page sends them from `modules/analysis/analysisSharing.ts`. |
| 1.43 | 2027-01-01 | Youngho Kim | A program of `NN_Analysis` behind the native host (ROADMAP F65, [`docs/ai-requests/`](ai-requests/DESIGN.md)): `agentProgram.ts` starts `nn_mcp` from a fixed folder and passes its MCP lines on; commands `agentCheck`, `agentStart`, `agentSend`, `agentStop`, messages `agentFound`, `agentStarted`, `agentError`, `agentMessage`, `agentEnded`. |
| 1.44 | 2027-01-01 | Youngho Kim | `agentProgram.ts` starts `nn_mcp` with `--chat` when `tools.ckpt` is in its folder. |
| 1.45 | 2027-01-01 | Youngho Kim | The native host keeps the outage history (ROADMAP F48, SRS.md FR-2.31): `nodejs/outageLog.ts`, fed by each round of `mcpWatch.ts` (option `onRound`); commands `outageWatchStart`, `outageWatchStop`, `outagesRead`, `outagesClear`, message `outages`. `background.ts` starts it when `outageHistory` is on. It shares one watch with the change notifications. |
| 1.46 | 2027-01-02 | Youngho Kim | `recordingLibrary.ts` in the native host: command `recordingList` makes the list of recordings and answers with an address on 127.0.0.1 (`docs/recording/` FR-12), the only HTTP that the host serves besides the local discovery server. |
| 1.47 | 2027-01-02 | Youngho Kim | Time-lapse (ROADMAP F55, [`docs/time-lapse/`](time-lapse/DESIGN.md)): `timeLapse.ts` in the native host, commands `timeLapseSet` and `timeLapseList`, message `timeLapseState`; `background.ts` starts it when `timeLapse` is on. `cameraSession.ts` is the Digest login that it shares with `eventWatch.ts`. `recordingLibrary.ts` lists `_hidden` and `_timelapse` copies and gives the pictures out. |
| 1.48 | 2027-01-02 | Youngho Kim | Live video of other vendors' cameras (ROADMAP F52, [`docs/onvif-live/`](onvif-live/DESIGN.md)): `onvifMedia.ts` and `rtspRelay.ts` in the native host, commands `onvifProfiles` and `rtspOpen`; `createRtspTransportFactory()` in `src/common/scripts/nativeWebSocketTransport.ts`; `OnvifDevice` has `service`, the address for ONVIF requests. |
| 1.49 | 2027-01-02 | Youngho Kim | The extension has a webhook too (ROADMAP F33, SRS.md FR-12.18): commands `webhookSend` and `webhookStop`, message `webhookResult`; the native host uses `nodejs/webhook.ts`, which now tells what became of a message. |

## Why this exists

This repo has two independent consumers of Wisenet SUNAPI UDP discovery:

- **The Chrome extension** (`src/chrome-extension/`) — a full camera/NVR player + discovery
  UI, loaded unpacked (`dist/chrome-extension/`).
- **The nodejs package's example server** (`src/nodejs/examples/server.ts`) — a small reference
  server demonstrating `UDPDiscovery` (`src/nodejs/udpDiscovery.ts`), originally with its own
  102-line throwaway static page.

Both discovery paths already parsed the exact same SUNAPI UDP wire format via the shared
`src/sunapi/` package (`response.ts`'s `toLegacyDeviceObject()`), so the raw discovered-device
shape — `chDeviceName`, `chIP`, `chMac`, `modelType`, `nHttpPort`, `nHttpsPort`, `httpType`,
`DDNSURL`, computed `url`/`rtspUrl`, etc. — was already byte-for-byte identical between them.
Given that, the standalone example page was deleted and the extension's full `window.html`/
`window.ts` UI was moved to `src/shared/` and made to serve **both** targets, each supplying its
own discovery *transport* and settings-persistence backend.

## What's shared vs target-specific

```
src/
  common/                     <- the page's parts outside the Vite bundle, and its native host clients
    css/{window,modal,table}.css
    scripts/
      socket.ts                (discovery transport — see "socket.ts" below)
      legacy-globals-bridge.js (rtsp-over-websocket ESM -> window globals bridge)
      nativeSunapiClient.ts, nativeWebSocketTransport.ts (native-host proxy — see
                                docs/native-https-proxy/; nativeWebSocketTransport.ts
                                also exports createNativeWebSocket(url, auth), used
                                only by src/shared-v2/'s sipCallStatusSocket.ts —
                                window-ui SRS FR-8.15. It polls
                                SIP status when the socket can't be opened)
    types/globals.d.ts
    tsconfig.socket.json        (emits, module: none — classic global script)

  shared-v2/                  <- the web page; see docs/window-ui/
    window.html, window.ts, modules/*.ts, css/
    tsconfig.window.json        (type-check only, module: ESNext, feeds Vite)
    vite.config.ts               (bundles window.ts -> build/shared-v2/window.js, one IIFE)

  component/                  <- reusable UI components, not shared/-specific;
                                  imported into window.ts by relative path
    switch/
      switch.ts                 (mountSwitch() — see "Reusable UI" below and
                                  docs/switch-component/)
      switch.css                 (copied into both dist/ css/ dirs by
                                  scripts/build.js, alongside src/common/css/)
    disclosure/
      disclosure.ts               (mountDisclosure() — see "Reusable UI" below
                                  and docs/disclosure-component/)
      disclosure.css               (copied into both dist/ css/ dirs, same as
                                  switch.css)

  chrome-extension/           <- extension-only
    manifest.json, background.ts, icons/, native-host/

  nodejs/                     <- nodejs package
    examples/server.ts        (the example server — now stateful, see below)
    udpDiscovery.ts, index.ts, cli.ts, csv.ts
    types/                    <- hand-written .d.ts, copied next to the built .js
```

`scripts/build.js`'s `buildWebPage()` assembles the page (`window.html`, the Vite-built `window.js`, the
separately-compiled `scripts/socket.js`, `legacy-globals-bridge.js`, `css/`, `icons/`, and the
`@melchi45/rtsp-over-websocket` vendor files) in `dist/shared-v2-preview/`, and the build copies that folder
into **both** `dist/chrome-extension/` and `dist/nodejs/examples/public/` — same relative structure in both,
so `window.html`'s `<script src="...">`/`<link href="...">` paths don't differ per target at all.

One Vite bundle serves both consumers: `window.ts`'s `chrome.*` call sites are *runtime*
feature-detected (`IS_EXTENSION`, see below), not built differently per target.

## `socket.ts`: the transport abstraction

`IS_EXTENSION = typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.connectNative`,
computed once at the top of `socket.ts`, also read by `window.ts` (declared ambiently in
`types/globals.d.ts`, since both are still classic global scripts / a Vite IIFE — no real
`import` between them).

| | Extension (`IS_EXTENSION` true) | Nodejs example (`IS_EXTENSION` false) |
|---|---|---|
| Transport | `chrome.runtime.connectNative(HOST_NAME)` — a native messaging host (`native-host/wisenet-udp-host.js`) does the actual UDP broadcast/listen, since `chrome.sockets.udp` isn't available to MV3 extensions | `new WebSocket(.../discover)` to the example server |
| `socket.start()` | connects native host, sends `{command:'start',...}` | opens the WS; server starts discovery on connect |
| `socket.broadcast()` | `{command:'broadcast'}` on the existing port | no server-side "re-broadcast" command — reconnects instead |
| `socket.stop()` | `port.postMessage({command:'stop'})` + `port.disconnect()` | `ws.close()` |
| Message shape | native host relays `{type:'device', device}` etc. | server sends the identical `{type:'device'|'listening'|'sent'|'error'|'parseError'|'done', ...}` shape |

Both paths funnel into the **same** `socket.onHostMessage()` → `socket.onDevice()` →
`socket.displayResult()` (raw SUNAPI fields → `{DeviceName, IPAddress, MACAddress, Port, URL,
Model, Protocol}`) → `window.dispatchEvent(new CustomEvent('discover', {detail: {data: result}}))`
pipeline — `window.ts`'s `addDiscoveredDeviceRow()` never needs to know which transport is
running. `extensionId`/`extensionId2`/`extensionId3` cross-extension forwarding stays wrapped in
its existing try/catch (throws harmlessly and is ignored when `chrome` doesn't exist at all,
same as before this change — no `IS_EXTENSION` guard needed there); each forward is also its own
`chrome.runtime.sendMessage(id, ...)` call, which must carry a `.catch(() => {})` of its own since
a synchronous try/catch does nothing for that call's own async rejection when the target id isn't
installed (the common case) — see `MEMORY.md`'s entry on the unhandled-rejection flood this was
found from.

`onDevice()`'s own `console.log("device", device)` is gated behind a `chrome.storage.local`
flag (`verboseDiscoveryLoggingEnabled`, key `verboseDiscoveryLogging`), off by default — see
[README.md § Debugging: verbose per-device discovery
logging](../README.md#debugging-verbose-per-device-discovery-logging) for the exact enable/disable
console commands. Backed by storage rather than a UI checkbox specifically because
`background.js`'s automatic-mode discovery has no UI to put a checkbox on; `socket.ts` reads it
once at load and keeps it live via `chrome.storage.onChanged`, mirroring `background.ts`'s own
`autoDiscoveryEnabled` pattern, rather than an async `chrome.storage.local.get()` per discovered
device.

## `window.ts`'s 4 direct `chrome.*` call sites

Everything else in `window.ts` is `chrome`-agnostic. Exactly 4 spots talk to `chrome.storage`/
`chrome.runtime` directly, each guarded by `IS_EXTENSION`:

1. **Auto-discovery toggle, read** — extension: `chrome.storage.local.get(...)`; nodejs:
   `fetch('/settings')`.
2. **Auto-discovery toggle, write** — extension: `chrome.storage.local.set(...)`; nodejs:
   `fetch('/settings', {method:'POST', ...})`.
3. **Catch up on already-known devices on load** — extension only
   (`chrome.runtime.sendMessage({type:'wisenet-request-known-devices'})`, answered by
   `background.ts`). Skipped entirely outside the extension: the WS transport already replays
   the server's cached known-devices as ordinary `'device'` messages right after connect (see
   below), which flow through the same `addDiscoveredDeviceRow()` pipeline — no second
   mechanism needed.
4. **Live broadcast listener** (`chrome.runtime.onMessage.addListener(...)` for
   `wisenet-discover-result`, forwarded from `background.ts`'s automatic-mode discovery) —
   extension only, for the same reason: one open WebSocket already receives everything the
   nodejs server's background loop finds.

Before this change, call site 4 was unguarded top-level code — it would throw synchronously
outside the extension and abort the rest of `window.ts`'s module-level setup (see `MEMORY.md`'s
`#broadcast`/`#usegmttime` entry for the same failure class found earlier in this codebase).

There's a 5th, opt-in `chrome.*` call site: `src/common/scripts/sharedNativeHost.ts`, with
`chrome.runtime.connectNative()` ports separate from `socket.hostPort` above: one for all requests of
`nativeSunapiClient.ts` and one for all streams of `nativeWebSocketTransport.ts`. They are used for the login to
HTTP devices (window-ui SRS FR-4.13, `src/shared-v2/modules/sunapiLogin.ts`) and when the
"Bypass Untrusted Certificate (Native Host)" checkbox is checked — a way to complete SUNAPI
requests against a camera/NVR with a self-signed HTTPS certificate without the manual
per-device/per-machine browser certificate-exception step, by having the native host (which sits
outside the browser's TLS trust store) make the HTTPS request instead. Extension-only, same as the
other 4. See [`native-https-proxy/DESIGN.md`](native-https-proxy/DESIGN.md) for the full design —
in short, it substitutes a `SunapiClientLike` implementation into the vendored
`@melchi45/rtsp-over-websocket` package's `SunapiManager.attach()`, a seam that package already
exposes for exactly this kind of transport substitution.

## Web pages: the GitHub Pages device-list bridge

`.github/workflows/pages.yml` publishes the `src/shared-v2/` page as a static demo with no
`examples/server.ts` behind it. To still show devices there, the extension lets that one origin in:

- `manifest.json` `externally_connectable.matches` lists `https://melchi45.github.io/*` (next to
  the existing `http://my.localhost/*`). Only pages matching it get `chrome.runtime.connect`.
- `background.ts` `onConnectExternal` re-checks `port.sender.origin` against
  `WEB_DISCOVERY_ORIGINS` and disconnects anything else, including ports from other extensions
  (those use `onMessageExternal`, which stays limited to the player extension ids).
- An accepted port gets `{type: 'wisenet-known-devices', devices}` (`socket.knownDevices`) at once,
  then `{type: 'wisenet-discover-result', detail}` for every new result. The results come from
  wrapping `socket.displayResult` in the service worker; `socket.ts` itself is unchanged.
- The page may send `{type: 'wisenet-start-discovery'}` (start, or re-broadcast if running). That
  is the whole surface: no native host, storage, or window access is exposed to the web page.
- If the extension can't be reached (no `chrome.runtime.connect`, or the port closes), the page
  falls back to the native host's `ws://127.0.0.1:<port>/discover` (`localWsBridge.ts`, window-ui
  FR-1.7) -- see "Local programs" below. `?transport=ws|extension` forces one, `?wsport=` the port.

## Local programs: the native host's WebSocket discovery server

For consumers `externally_connectable` cannot reach (non-Chromium browsers, desktop apps, scripts),
the native host can also serve discovery results on `ws://127.0.0.1:<port>/discover` (default port
47711), in parallel with the channels above. Off by default; full spec in
[`local-ws-discovery-server/`](local-ws-discovery-server/) (MRD/PRD/SRS/DESIGN/TC).

- The server is in `native-host/wisenet-udp-host.ts` (`discoveryServerStart`/`discoveryServerStop`),
  because a service worker cannot listen. Every parsed reply goes to stdio and to every client.
- Same messages as `examples/server.ts`'s `WS /discover` (`{type:'device', device}`), so one client
  works with either server.
- Access: loopback bind and `Host`; an `Origin` header must be in the allowlist; no `Origin` needs
  `?token=`. Clients can only read devices and ask for a rate-limited re-broadcast.
- `background.ts` sends start/stop from `chrome.storage.local['localDiscoveryServer']` and keeps the
  host's status in `chrome.storage.session['localDiscoveryServerStatus']`. It does so by wrapping
  `socket.onHostMessage`/`onHostDisconnect`/`start`/`stop` right after `importScripts()`, the same
  "wrap, don't edit `socket.ts`" approach as the `displayResult` wrap above.
- AI apps read the same devices over MCP (ROADMAP F37): the app starts the host with `--mcp`, a second process that serves
  stdio and is a client of this server. It finds port and token in a file that the host writes while the server listens
  (`localServerFile.ts`), or in `WISENET_DISCOVERY_TOKEN`. Without the server it runs its own round.
  `mcpServer.ts` has the protocol, `mcpDevices.ts` the devices, `mcpWatch.ts` and `mcpEvents.ts` their changes; all are in
  `src/nodejs/`, because the npm package's `wisenet-discover --mcp` uses them too. Setup, tools and roadmap: [mcp-server.md](mcp-server.md).
- The same MCP server also answers over HTTP, at `/mcp` on this server's port (`native-host/mcpHttp.ts`): in the browser's host itself, from its
  own device list, always with the token. Spec: [local-ws-discovery-server/SRS.md](local-ws-discovery-server/SRS.md) FR-7.
- The settings UI is `src/shared-v2/` only (window-ui SRS FR-12.11); `src/shared/` has none.

## Opening the window at browser startup

`background.ts` opens `window.html` only on request (toolbar icon, its context menu, an external
`{window:true}` message) -- and, opt-in, once when the browser starts: on its first run in a browser
session (a `chrome.storage.session` flag; `onStartup` alone misses unpacked extensions loaded with
`--load-extension`), it reads `chrome.storage.local['openWindowOnStartup'] = {enabled, minimized}` and
calls the same `openAppWindow()` the icon uses (minimizing the new window when asked). A reload of the
extension (`onInstalled` reason `update`) does not open it. Off by default; set from the
⚙️ Settings dashboard's extension-only "Browser startup" section (`src/shared-v2/modules/
startupWindowSettings.ts`, window-ui SRS FR-12.12). Automatic discovery at startup does not depend on
it. `src/shared/` has no such setting.

## `examples/server.ts`: mirroring `background.ts`'s role

The extension's `background.ts` (MV3 service worker) runs discovery continuously, keeps a
`socket.knownDevices` cache, and answers `wisenet-request-known-devices` so a newly-opened
`window.html` can catch up. `examples/server.ts` now does the nodejs-side equivalent:

- `knownDevices` (module-level, keyed by `chIP`) — replayed to each new WS connection before
  anything else.
- `connectedClients` (a `Set` of open WS connections) — every device the background loop finds
  gets pushed to all of them (`broadcastToClients`), mirroring `chrome.runtime.sendMessage`'s
  extension-wide broadcast.
- A background scan every `AUTO_DISCOVERY_INTERVAL_MS` (30s): a **fresh, short-lived**
  `UDPDiscovery({timeout: 5000})` per round, not one long-lived bound socket — simpler and
  equally correct, and needs zero changes to `udpDiscovery.ts` itself.
- `GET/POST /settings` (`{autoDiscoveryEnabled}`) — the nodejs-side equivalent of
  `chrome.storage.local`'s role for the toggle.
- `WEBHOOK_URL` (environment only, ROADMAP F33; the extension has a setting of its own, window-ui SRS FR-12.18): every answer goes through
  `noteDevice()` to `DeviceChanges`, and each background round without an error calls `roundFinished()`. Its changes are
  sent by `Webhook`. Rules and message format: [`src/nodejs/README.md`](../src/nodejs/README.md#webhook-devices-added-and-gone).
- `WS /discover`: on connect, replays `knownDevices`, then runs one immediate round (mirrors
  clicking "Start Discovery"). The connection **stays open** after that round's `'done'` — it
  used to `ws.close()` immediately, but now keeps streaming whatever the background loop finds
  next, closing only when the client disconnects (mirrors the native-messaging transport
  staying connected until the extension calls `stop()`).
- A small static-file handler (`serveStaticFile`) for `/window.js`, `/css/*.css`,
  `/scripts/*.js`, `/external-lib/**` — the original server only special-cased `GET /` and
  `/discover`; `window.html` now references many more files than the old single-file page did.

## Data flow

```mermaid
flowchart TB
  subgraph Extension["Chrome extension"]
    NH["native-host/wisenet-udp-host.js\n(raw UDP broadcast/listen)"]
    BG["background.ts\n(automatic mode, knownDevices cache)"]
    SK1["socket.ts\nIS_EXTENSION=true"]
  end
  subgraph Nodejs["nodejs example server"]
    SRV["examples/server.ts\n(background loop, knownDevices cache, /settings)"]
    UDP["udpDiscovery.ts (dgram)"]
    SK2["socket.ts\nIS_EXTENSION=false"]
  end
  SUNAPI["sunapi/response.ts\ntoLegacyDeviceObject()\n(shared parser)"]

  NH -->|chrome.runtime.connectNative| SK1
  BG -.->|chrome.runtime.onMessage\nwisenet-discover-result| SK1
  UDP --> SRV
  SRV -->|WebSocket /discover| SK2

  SUNAPI --> NH
  SUNAPI --> UDP

  SK1 --> DR["socket.displayResult()\n(raw fields -> UI record)"]
  SK2 --> DR
  DR -->|window.dispatchEvent('discover')| WT["window.ts\naddDiscoveredDeviceRow()"]
```

## Discovery result views: table vs. star topology

See [`docs/star-topology/`](star-topology/) (MRD/PRD/SRS/DESIGN/TC) for the full spec — this
section is a brief pointer, the same relationship `docs/native-https-proxy/` has to this file for
that feature. In particular, [`docs/star-topology/DESIGN.md`](star-topology/DESIGN.md)'s
"Interaction stability" section covers a non-obvious point not repeated here: every
`renderDiscoveryTopology()` call **destroys and reconstructs** the `vis.Network` instance from
scratch rather than reusing it via `setOptions()`/`setData()` — reuse was tried first and caused
every interaction (hover/click/drag) to misbehave after a search/group-by re-render.

In the shipped `src/shared-v2/` page the list's toolbar also has **Export CSV** (window-ui SRS FR-2.11). Its
cell formatting, `src/nodejs/csv.ts`, is shared with the npm package's `wisenet-discover` command
(`src/nodejs/cli.ts`). It also marks new, conflicting and default-IP devices and lists the ones that
stopped answering (`modules/discoveryChecks.ts`, SRS FR-2.12).

Both transports add `outsideSubnet` to each device (`src/sunapi/localSubnet.ts`: is it in none of the PC's
subnets?). `socket.ts` passes it on as `OutsideSubnet`, only when true. Players and web pages that get
devices from the extension see that flag, never the PC's addresses. Saved devices (SRS FR-2.13) are
page-side only.

`#discovery_view_type` (`window.html`, next to `#datatable_search`) toggles between the original
`#datatable` table and `#datatable_topology`, a node-link diagram rendered by
`renderDiscoveryTopology()`. Both views read the same `dataSet: string[][]` — `addDiscoveredDeviceRow()`
is still the single write path; the topology view adds no second data source. `dataSet` stays a
flat, IP-keyed list (see above) — SUNAPI discovery has no parent/child device field, so the
topology's hub nodes are always a client-side derivation, not real network topology, and hub nodes
are never linked to each other for the same reason — **except** the `ip` grouping's own
`/8`→`/16`→`/24` hub chain, which *is* linked hub-to-hub because IP-subnet containment is a real
relationship read directly off the group key, not a fabricated one (see
`docs/star-topology/DESIGN.md`'s "The `ip` grouping's hub hierarchy" section for the
`getIpHubChain()`/dedup/color-cycling details). See `MEMORY.md`'s "Discovery result 'Star
Topology' view" entry for why this needed no new dependency (`vis.Network` ships in the same `vis`
package already used for the playback `Timeline`, already fully bundled via `window.ts`'s `import
* as vis from 'vis'`) and what would be needed for a real NVR→channel hierarchy instead. Selecting
a device — a table row click or a topology leaf-node click — both funnel through the shared
`applyDiscoveredDeviceSelection(row_data)`; a leaf node's `id` is always the device's IP address
(the same dedup key `addDiscoveredDeviceRow()` already uses), regardless of how it's grouped, so
that lookup never has to change.

### Group by: which column decides the hub a device belongs to

`#discovery_topology_group_by` (visible only while the topology view is active, same show/hide
pattern as `#datatable_topology` itself) selects the `dataSet` column `renderDiscoveryTopology()`
groups by. `getTopologyGroupKey(row, groupBy)` extracts the key, `getTopologyHubLabel(key,
groupBy)` formats the hub's label:

| `groupBy` value | `dataSet` index | key extraction | hub label |
|---|---|---|---|
| `ip` (default) | 1 (IPAddress) | first 3 dot-segments (`/24`), plus `/16`/`/8` ancestor hubs chained above it | `"{key}.0/24"` (`/16`: `"{key}.0.0/16"`, `/8`: `"{key}.0.0.0/8"`) |
| `name` | 0 (DeviceName) | substring before the first `-` (whole value if none) | `"{key}"` |
| `mac` | 2 (MACAddress) | first 3 colon-segments (OUI/vendor prefix) | `"{key} (OUI)"` |
| `port` | 3 (Port) | exact value | `"Port {key}"` |
| `protocol` | 5 (Protocol) | exact value | `"{key}"` |

`Http URL` (index 4) is not a grouping option — it's derived from IP+port, not an independent
dimension. MAC addresses are confirmed colon-separated (`"00:09:18:AB:CD:EF"`-shaped): `chMAC` in
`src/sunapi/protocol.ts` is an 18-byte null-terminated wire string, and 17 chars + a null
terminator is exactly that format. `name`'s "prefix before the first `-`" rule matches Wisenet/
Hanwha model-line codes (`PNM-9322VQP` → `PNM`, `QNO-8010R` → `QNO`).

### Search filters and zooms the topology view too — by reusing the table's own row-match predicate

`#datatable_search` already filters the table by testing whether *any* cell in a `dataSet` row
contains the search text (`renderDiscoveryTable()`'s filter). `renderDiscoveryTopology()` reuses
that exact same per-row predicate to decide which leaves to include, rather than inventing a
second, per-`groupBy`-type matching rule — a hub is kept whenever it has at least one matching
leaf, computed as a side effect of one pass over `dataSet`. This is enough on its own to produce
prefix-drill-down behavior for every `groupBy` type, because every hub label is itself derived
from a literal substring of its leaves' own field values: typing `"192."` matches every leaf whose
IP contains it, which can span several `/24` hubs at once (typing `"192.168."` then `"192.168.
214."` narrows further, same mechanism); typing `"P"` while grouped by `name` matches every leaf
whose Name contains it, spanning multiple hubs at once (e.g. "PNM"/"PNO"/"PND"). No hub is ever
special-cased as "the" match — all currently-matching hubs and their matching leaves stay, and
`visNetwork.fit({ animation: {...} })` is called after `setData()` so the camera bounds to
whatever's left, whether that's one cluster or several. An empty search text is a no-op (same
full-graph behavior as before). Changing `#discovery_topology_group_by` re-runs this same
render/filter/fit pipeline from scratch.

## Playback controls: manual time range, timeline search, UTC

The Playback panel (`#playback_control` in `window.html`) has three independent controls below
the `#timeline` vis.js widget, each with its own execution model — worth keeping straight since
they look superficially similar (all read `#start_date`/`#start_time`/`#end_date`/`#end_time`):

- **Search Overlapped Id** / **Search Date** — two separate buttons, each triggering an
  unrelated SUNAPI call (`getOverlappedIdList` vs. `getCalendarSearch`). These are *not* a
  toggle: an earlier iteration merged them into one segmented-toggle + single "Search" button
  (mirroring the pattern below) and had to be reverted — the two aren't alternate ways of running
  the same action, they're genuinely different actions a user may want either or both of.
- **Search Timeline** (`search_timeline` button) — *is* a toggle:
  `#search_timeline_range_toggle` (1 Day / 3 Month, a `segmentedToggle` — see below) picks which
  of `search_oneday_timeline()`/`search_three_month_timeline()` the shared
  `runTimelineSearch(start, end)` helper actually runs. Both call the same `getTimeline()` +
  `updateTimeline()` pipeline; they only differ in how the date range is computed — "1 Day" uses
  the Manual Start/End Time fields as-is, "3 Month" ignores Manual End Time and always spans 3
  months forward from Manual Start Time (there's no server-side "3 month" SUNAPI mode, it's a
  client-side convenience). **The lesson from the revert above**: this segmented-toggle-plus-one-
  button shape only fits when the two options are alternate executions of one action; two
  genuinely independent actions (like Overlapped Id/Date) should stay separate buttons.
- **Manual End Time** is opt-in via the `#support_end_time` checkbox (`onchangesupportendtime()`)
  — unchecked (the default) hides `#manual_end_time_group` and clears the player element's
  `endTime` to `null` rather than leaving a stale value set. `endTime === null` is not an error
  state for `rtsp-over-websocket`: `RTSPOverWebSocket.ts`'s `play()`/`generateRTSPURL()` already
  treat a null/undefined `endTime` as "no end" — an open-ended playback range from `startTime`
  onward — so no library-side change was needed, only not setting it from this UI when the
  checkbox is off.

**`SearchByUTCTime` capability gating.** SUNAPI's Timeline Search only honors a `Z`-suffixed
(UTC) `FromDate`/`ToDate` when the device's own `/stw-cgi/attributes.cgi` response declares
`SearchByUTCTime=true` (SUNAPI Application Programmer's Guide §8.6) — sending `Z` to a device
that doesn't declare support isn't guaranteed to be interpreted as UTC. `applySearchByUTCTimeCapability()`
(called from the same `initPromise.then(attributes => ...)` continuation that already reads
`attributes.MaxChannel`/`.IsAndroid`) disables `#use_gmt` ("Use timezone" — the checkbox that
appends `Z` throughout `search_overlapped_id`/`search_date`/`search_oneday_timeline`/the playback
timeline) whenever the capability isn't declared `true`, forcing it off first if it was already
checked. **Non-obvious part**: `attributes` here is *either* a parsed object (JSON-firmware
devices) *or* a raw XML string (see this file's own comment trail at the `deviceInformation.attributes.IsAndroid`
call site — no XML capabilities parser ships with the extension, a previous ~2500-line one was
removed). `getCapabilityValue()` reads a single named `<attribute value="...">` out of either
shape via a targeted regex on the string case, rather than resurrecting a full parser just for
this one field. `MaxChannel`/`IsAndroid` have the same object-vs-string exposure and silently
read as `undefined` on an XML-firmware device today — a known, not-yet-fixed gap, not something
`getCapabilityValue()` was extended to cover since nothing currently depends on it doing so.

## Responsive layout: `.field` wraps its own children, not just the `<=768px` breakpoint

`css/window.css`'s `.field`/`.field-row` pair (a `.field-row` holds several `.field`s side by
side; a `.field` holds one labeled control or a whole button group, e.g. `#live_control`'s
Play/Stop/Pause/Resume/Download Img./Capture buttons plus playback.ts's dynamically-appended
`#timestamp_date`/`#timestamp_time` pair) both need `flex-wrap: wrap` — `.field-row` always had
it, but `.field` itself used to only get it inside the `@media (max-width: 768px)` block, on the
assumption that a `.field`'s own contents could only overflow on a phone-width *viewport*.

That assumption doesn't hold: `#right_panel` isn't only sized by the viewport — `#drag` (see
`#right_panel`/`#drag` above) lets the user resize it directly, independent of the browser
window's width, so a `.field` with many children can overflow a narrowed `#right_panel` at any
viewport width, well above 768px. With `.field` only wrapping below that breakpoint, dragging
`#right_panel` narrower left a wide `.field` like `#live_control` (especially once the
`#timestamp_date`/`#timestamp_time` pair exist) overlapping/clipped against neighboring controls
instead of wrapping onto a new line the way `.field-row` already does for its `.field` children.
Reported directly by the user with a screenshot. Fix: `flex-wrap: wrap` moved onto the base
`.field` rule unconditionally (harmless when there's room — it only visibly wraps once content
doesn't fit), so the mobile-only override was removed as redundant. Applies to both `dist/`
outputs and to `src/shared-v2/` too, since `css/window.css` is `src/common/`'s and is not one of
the files `build:shared-v2` overwrites (only `window.html`/`window.js`/`scripts/socket.js` and
`css/calendar.css`/`css/event-timeline.css` are).

## Reusable UI: the switch component (`src/component/switch/`)

See [`docs/switch-component/`](switch-component/) (MRD/PRD/SRS/DESIGN/TC) for the full spec — this
section is a brief pointer, the same relationship this file has with `docs/star-topology/`/
`docs/native-https-proxy/`. `src/component/switch/switch.ts`'s `mountSwitch()` progressively
enhances existing checkbox/radio-group/button-group markup into a themed pill or iOS-style slider,
replacing what used to be three separate ad hoc mechanisms (a hand-rolled `.theme-switch` slider,
static `.segmented-toggle` radio/button markup, and `segmentedToggle.ts`'s one checkbox-only helper
— now deleted). Seven of this UI's switch-shaped controls are mounted through it: dark mode
(`#theme_switch`), HTTP/HTTPS protocol (`#http_type_toggle`), Live/Playback (`#play_type_toggle`),
the Playback 1 Day/3 Month range (`#search_timeline_range_toggle`), SUNAPI On/Off
(`#sunapi_toggle`), Audio Control Unmute/Mute (`#mute_toggle`, a button-group target — `#unmute`/
`#mute` themselves, restyled from plain buttons but otherwise unchanged), and Talk Off/On
(`#talk_toggle`, added together with `#mute_toggle` at the same time, both requested directly by the
user) — every one of their pre-existing `document.getElementById(...).checked`/
`querySelector('input[name="..."]:checked')` call sites in `window.ts` kept working unchanged through
the migration, since `mountSwitch()` never replaces the original input(s)/ids/names, only adds
sibling label/knob elements and CSS classes around them. `#use_gmt` ("Use timezone") is a plain,
unrestyled checkbox still — only `src/shared-v2/`'s equivalent (`#use_gmt_toggle`) was migrated (see
`docs/window-ui/`), this file's own tree was out of scope for that change.
`#talk` itself was previously entirely unwired (checking/unchecking it had no effect) — `changetalk()`
now calls the player's real `talk(flag: boolean)` method (an `'audioOut'` control command,
`@melchi45/rtsp-over-websocket`'s `RTSPOverWebSocket.ts`), gated on `isplay` the same way the
pre-existing `mute()`/`unmute()` already are. See `docs/switch-component/DESIGN.md`'s v1.1 entry for
the disabled-styling CSS this needed (checkbox and button-group targets previously had none, only the
radio-group target did) and `MEMORY.md` for the `isplay`-is-getter-only gotcha found while verifying
this with Playwright.

## Reusable UI: the disclosure component (`src/component/disclosure/`)

See [`docs/disclosure-component/`](disclosure-component/) (MRD/PRD/SRS/DESIGN/TC) for the full spec
— same brief-pointer relationship as the switch component above.
`src/component/disclosure/disclosure.ts`'s `mountDisclosure()` progressively enhances an existing
native `<details>`/`<summary>` element, used for the three collapsible log panels at the bottom of
`window.html`: Debug Information (`#debug_disclosure`, with its "Use"/"Clear" header controls
passed as `headerCheckboxId`/`headerButtonId`), Discovery (`#discovery_disclosure`), and RTSP
(`#rtsp_disclosure`) — all three start collapsed and don't persist state across reloads. Built on
`<details>`/`<summary>` rather than a hand-rolled `aria-expanded` widget specifically so open/close,
keyboard activation, and the correct semantics come from the browser for free; the only JS problem
`mountDisclosure()` actually solves is stopping a header control's click from bubbling up through
`<summary>` and also toggling the panel.

## Control panel data binding: device selection & SUNAPI response

See [`docs/control-panel-data-binding.md`](control-panel-data-binding.md) for the full field-by-
field spec of three existing (not new) `window.ts` behaviors that populate the Control panel
automatically rather than from direct user input: selecting a discovered device
(`applyDiscoveredDeviceSelection()` — hostname/port/protocol/native-TLS-proxy/webview fields),
switching the "Plyaer List:" dropdown between already-existing `<rtsp-over-websocket>` elements
(`on_player_select()` — reads that element's own current attributes back into the panel, no
network request), and turning "SUNAPI:" On (`initSunapiManager()`'s request chain — channel list,
video source/profile display, timezone, play-button state).

## Before/after touching `src/common/` or `server.ts`

Read this file first. After changing `socket.ts`, the native host clients, or `server.ts`'s
discovery/settings pieces, update this file in the same change, and add a memory entry
([`MEMORY.md`](../MEMORY.md)) for a non-obvious decision. Changes here affect **both**
`dist/chrome-extension/` and `dist/nodejs/examples/public/`: run `npm run build` and verify both. The
[`shared-window`](../.claude/skills/shared-window/SKILL.md) skill has the checklist. Changes to the page
itself follow [docs/window-ui/](window-ui/).
