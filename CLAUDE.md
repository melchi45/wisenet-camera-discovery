# CLAUDE.md

Guidance for Claude Code (or any agent) working in this repository.

## What this is

WiseNet/Hanwha Chrome IP Installer — a Chrome extension (`dist/chrome-extension/`, "Load
unpacked") for discovering and viewing Wisenet cameras/NVRs, plus a standalone Node.js UDP
discovery package (`dist/nodejs/`, `wisenet-udp-discovery` on npm). Both consumers share the
same SUNAPI wire-format implementation (`src/sunapi/`) and, since the dual-target UI change, the
same web front end (`src/shared-v2/`, with `src/common/`) — see
[docs/architecture.md](docs/architecture.md) for the full write-up before touching either.

TypeScript sources live under `src/`; `dist/` and `build/` are generated/gitignored — always
rebuild after pulling.

## Build & run

```bash
npm install
npm run build              # everything: dist/chrome-extension/, dist/nodejs/ and dist/shared-v2-preview/ (the web page
                            # alone, which the Playwright suite serves)
npm run build:extension    # compile only, no assembly: background.ts, socket.ts and the Vite bundle
npm run build:node         # just tsc -p tsconfig.node.json
npm run build:native-host-exe # after `npm run build`: the native host as one executable with Node.js inside (this OS)
npm run build:shared-v2    # only the web page: rebuilds dist/shared-v2-preview/ and copies it into the outputs that
                            # already exist. Quicker than a full build while working on src/shared-v2/
npm run build:shared-v2:dev # same as build:shared-v2, unminified (vite build --mode development) --
                            # for browser debugging; sourcemaps are on for both, see below
npm run start               # builds dist/nodejs/, then runs the example server (http://localhost:8080/)
npm run clean               # removes dist/ and build/
npm run lint                # ESLint (eslint.config.mjs): bug-finding rules only, no formatter -- run by CI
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

These look like bugs of the repo but are not. Details and fixes:
[docs/environment-gotchas.md](docs/environment-gotchas.md).

- **`ENOENT`/`EACCES`/`ENOTEMPTY`/`EBUSY` while building on `/mnt/<drive>`**: antivirus, or a browser that
  still runs the extension. After such a build check the log and that `dist/chrome-extension/` is complete:
  a failed one is left half-deleted while the browser keeps running it.
- **`Cannot find module '@rollup/rollup-…'`**: `npm install` was last run from the other side (WSL or
  Windows). Run a plain `npm install` again; do not delete `node_modules` or `package-lock.json`.
- **WSL2 can't reach real cameras by UDP broadcast**: run discovery from a real Windows process.
- **`npm install` fails with `EALLOWREMOTE`**: run `node scripts/setup-github-packages-auth.js <PAT>` once;
  do not disable `allow-remote`.
- **`net::ERR_CERT_AUTHORITY_INVALID`**: the camera's certificate is self-signed. Read
  [docs/native-https-proxy/](docs/native-https-proxy/) before touching `nativeSunapiClient.ts` or the
  native host's `httpRequest`.
- **Web page changes affect both `dist/` outputs** — `npm run build` builds both; don't
  assume a fix verified only against the extension (or only against the example server) is done.
  See `docs/architecture.md`'s own closing note.

## Conventions

- This codebase has Korean comments throughout `window.ts` and elsewhere — that's expected and
  fine to keep/add to; there's no English-only rule here.
- **A release comes when a stage of [ROADMAP.md](ROADMAP.md#release-stages) is complete, not with each change** (the owner, 2026-12-31). A pull request does not change the version;
  describe what it adds in README's "Not released yet". The last one of a stage bumps the **patch** version (1.5.0 → 1.5.1), also with new features. Bump minor or major only when
  the owner asks for it.
- `dist/` and `build/` are pure build output — don't hand-edit anything there.
- Prefer small, targeted edits. If something looks odd, look for a comment nearby or an entry in
  `MEMORY.md` that explains it before "fixing" it.
- See [`MEMORY.md`](MEMORY.md) for non-obvious past decisions and bugs found/fixed in this repo. It is
  the index; the entries are in `docs/memory/<area>.md`. A new entry goes at the end of its area's file
  **and** into the index (`npm run test:unit` checks that they match).
- **Every `src/common/` or `examples/server.ts` change updates `docs/architecture.md`, and every
  `src/shared-v2/` change updates `docs/window-ui/`, in the same change.** This applies per edit, not
  per conversation, and includes a memory entry for anything non-obvious. The `shared-window` and
  `window-ui` skills have the checklists.
- Where a doc, comment or memory entry names `src/shared/`, "the original", "the legacy page" or "the old
  page", it means the page that `src/shared-v2/` replaced. It was removed on 2026-12-26 (ROADMAP M1); read
  it with `git show v1.3.5:src/shared/window.ts`.
- `src/common/` holds the parts of the web page outside its bundle or shared with other code: `scripts/`
  (`socket.ts`, the native host's SUNAPI and WebSocket clients, `legacy-globals-bridge.js`,
  `player-extension-ids.json`), `css/` (`window`, `table`, `modal`) and `types/`.
- `src/shared-v2/` is the web page, written from a full spec: read [`docs/window-ui/`](docs/window-ui/) before
  touching it. A `docs/<name>-component/` folder is the spec of `src/component/<name>/`.

## Before changing a part of the page

Read its section in [docs/page-notes.md](docs/page-notes.md) and the spec that it names. Add new notes
there, not here: this file is loaded into every session. `npm run test:unit` checks the links.

| Part | Section |
|---|---|
| Discovery list, Star Topology | [Table and Star Topology](docs/page-notes.md#discovery-table-and-star-topology) |
| Any switch or toggle | [Switches](docs/page-notes.md#switches) |
| Debug / Discovery / RTSP / ONVIF panels | [Collapsible panels](docs/page-notes.md#collapsible-panels), [Log panels](docs/page-notes.md#log-panels-scroll-search-and-memory), [Log dock](docs/page-notes.md#log-dock) |
| Save to file, ⚙️ Settings, page header | [Log archive, settings, header](docs/page-notes.md#log-archive-settings-dashboard-and-page-header) |
| Connection card, Control tabs | [Control panel](docs/page-notes.md#control-panel) |
| Playback | [Timeline](docs/page-notes.md#playback-timeline), [Calendar](docs/page-notes.md#playback-calendar) |
| Several channels at once | [Channel grid](docs/page-notes.md#channel-grid) |
| Player events, ONVIF toasts, Dewarp | [Player events](docs/page-notes.md#player-events), [Toasts](docs/page-notes.md#onvif-event-toasts), [Fisheye](docs/page-notes.md#fisheye-dewarp) |
| Video analysis (boxes, counts) | [Video analysis](docs/page-notes.md#video-analysis) |
| Ask about the cameras (NN_Analysis, AI services) | [Questions about the cameras](docs/page-notes.md#questions-about-the-cameras) |
| Recording | [Recording](docs/page-notes.md#recording) |
| Event alerts with the window closed | [Event alerts](docs/page-notes.md#event-alerts) |
| Time-lapse with the window closed | [Time-lapse](docs/page-notes.md#time-lapse) |
| Settings of devices (time, video, backup) | [Changing settings of devices](docs/page-notes.md#changing-settings-of-devices) |
| Local `ws://` discovery server | [Local WebSocket discovery server](docs/page-notes.md#local-websocket-discovery-server) |
| Any text people see | [Translations](docs/page-notes.md#translations) |
| Build, page tests | [Page source and build](docs/page-notes.md#page-source-and-build), [Playwright page suite](docs/page-notes.md#playwright-page-suite) |

Never:

- Never call `addEventListener` on the player for a player event outside `playerEvents.ts`: the player keeps
  **one listener per event type** and drops the rest silently. Use `subscribePlayerEvent()`
  (`playerEventHub.ts`) and `event.target`.
- Never assign `player.sunapiClient = client`: use `attachSunapiClient()` (`playerSunapiClient.ts`). The player then sends a synchronous
  request that stops the page. Assigning `null` is fine.
- Never read or assign a log panel's `value` in `appendLogPanelLine()`: it only splices with
  `setRangeText()`. Rebuilding `value` per line is what made the browser slow.
- Never add page chrome inside `#video-panel`; its size is locked to the video. A new child of `<body>`
  must fit in its column flex layout, or `#container` is clipped.
- Never build a switch or a collapsible panel by hand: use `mountSwitch()` and `mountDisclosure()`.
- Never hide a log dock `<summary>`: the four stay visible as tabs, and tests click them.
- Never add visible text without a key in `messages/en.ts` and every other language table (the build fails).
  Existing English text in `en.ts` stays exactly as it is.
- Never loosen the local discovery server's Origin, token or `Host` checks without reading its spec.
- Never add a fisheye lens to `fisheyeLens.ts` that was not verified on that model.
