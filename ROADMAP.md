# Roadmap

Open items that are known but not yet scheduled or decided. Released and merged work is listed
in [README.md](README.md#milestones); per-feature specs live under [`docs/`](docs/).

Each item says what is undecided. When one is picked up, move it to the README milestone it
ships in and delete it here.

Items are grouped by area and ordered by suggested priority within each group. None is scheduled.
Every item here also has a row in README.md's [Planned (roadmap)](README.md#planned-roadmap) table:
add, change or remove both together.

## Features

### F1. Device network setup over UDP (IP Installer)

Discovery only sends `DEF_REQ_SCAN_EXT` today, although `src/sunapi/protocol.ts` already defines
the setup opcodes and their replies: `DEF_REQ_APPLY_EXT` (7) / `DEF_RES_APPLY_EXT` (23) and
`DEF_REQ_APPLY_PASSWORD` (9) / `DEF_RES_APPLY_PASSWORD` (25), plus the error replies
(`DEF_RES_APPLY_ERR`, `DEF_RES_PASSWORD_ERR`, `DEF_RES_APPLY_PASSWORD_ERR`,
`DEF_RES_ROUTER_CONN_ERR`). Candidates:

- Change one device's IP, subnet mask, gateway, ports and DHCP/static mode from the discovery list.
- Set the first password on a factory-reset device.
- Assign IPs to several selected devices from a start address.

Undecided: which of the three come first; whether the Node.js package and the example server get
it too or only the extension's native host; the confirmation flow against misconfiguring a
device; and which real devices it is verified on (it changes device settings, so it needs a test
camera that may be reconfigured). Needs a spec under `docs/` (MRD/PRD/SRS/DESIGN/TC) first.

### F2. Export the discovery list

Save the list (name, model, IP, MAC, ports, firmware, URL) as CSV, for installation reports and
asset lists. Undecided: CSV only or also XLSX; all rows or the current search filter's rows.

### F3. Discovery list checks

- Mark devices that are new or gone since the previous round (fits the automatic discovery loop).
- Flag IP conflicts (two MACs answering with one IP), devices outside the PC's subnet, and devices
  still on a factory default IP.

Undecided: where "previous round" is kept (per session or persisted), and how the flags show in
the Table and Star Topology views.

### F4. Batch device check

Connect to several selected devices over SUNAPI and collect firmware version, model and
recording state into one table, reusing `src/shared-v2/modules/device.ts`. Undecided: how
credentials are given for many devices (one shared password or per device), and how many
connections run at once.

### F5. Multi-camera view

Play 2×2 / 3×3 cameras at once; today one player plays one camera. Undecided: the stream profile
per tile (a low-resolution profile by default?), CPU/memory limits in the browser, and whether
Playback joins it or it stays Live only.

### F6. PTZ control

Pan/tilt/zoom and presets for PTZ cameras over SUNAPI; nothing in `src/shared-v2/` handles PTZ
today. Undecided: the control surface (overlay on the video or a Control panel tab), and which
PTZ models it is verified on.

### F7. Export a playback range

Save a range picked on the Playback timeline to a file. Undecided: how much of this the existing
backup flow (`src/shared-v2/modules/backup.ts`) already covers, and the file format.

### F8. Wider discovery

- ONVIF WS-Discovery, so devices from other vendors show in the same list.
- Discovery across subnets by an IP range, where the broadcast doesn't reach.

Undecided: whether non-Hanwha devices are in scope at all, and how the list marks which protocol
found a device.

### F9. UI languages (Korean first)

All UI text is English and fixed; nothing uses `chrome.i18n` or `_locales`. Undecided: which
languages, and whether the extension, the web demo and the Node.js example page share one
mechanism.

### F10. Firefox extension

`manifest.json` has no `browser_specific_settings`, so the extension is Chrome/Edge only. Firefox
supports MV3 extensions and native messaging; today Firefox users get only the web demo through
the local WebSocket discovery server. Undecided: whether there is demand, and extending the native
host install scripts to register with Firefox.

### F11. Optional saved device credentials

Credentials are never stored today by design: the recent devices list keeps only name, IP, port
and protocol (window-ui SRS FR-4.12.4). With many devices, and for F4, typing passwords every time
gets slow. Undecided: whether to add it at all, and if so the security design (encryption, where
it is kept, how it is cleared).

## Maintenance

### M1. Retire `src/shared/`

`src/shared-v2/` is what ships; `src/shared/` is still built (`dist/legacy-preview/`) as the
baseline of `tests/window-ui-equivalence/`, and `src/shared-v2/` still imports from
`src/shared/scripts/` (e.g. `nativeWebSocketTransport`). Retiring it means moving the shared
scripts to a neutral place, turning the equivalence tests into `src/shared-v2/`-only tests with
fixed expectations, then removing the old page and its build step. Undecided: when the
equivalence baseline is no longer needed. Large change: plan first.

### M2. Extension-target tests

Playwright drives only the Node.js target (`IS_EXTENSION=false`), so the native-host certificate
bypass, `chrome.*` APIs, the web demo bridge (`onConnectExternal`) and the local WebSocket
discovery server have no automated test. Edge loads `dist/chrome-extension/` with
`--load-extension` under Playwright (used for the README screenshots). Undecided: whether CI can
run a headed Edge, and how the native host is stubbed there.

### M3. Split `MEMORY.md` and `CLAUDE.md`

`MEMORY.md` is about 4,600 lines. Undecided: the split (by area, e.g. `docs/memory/<area>.md`) and
which old entries can go.

### M4. Replace dated libraries

- `vis@4.20.1-SNAPSHOT` is discontinued and now serves only Star Topology's `vis.Network`
  (docs/star-topology/); `vis-network` is its maintained successor.
- `moment` / `moment-timezone` are in maintenance mode; `Intl` (and `Temporal` where available)
  can cover the Playback time zone handling.

Undecided: one change or one per library, and the regression tests needed around Playback time
zones (see `MEMORY.md`'s time zone entries). Fits well with M1.

## Distribution

### D1. Native host without a separate Node.js install

The host needs Node.js in `PATH` and a per-PC script run, which must be re-run whenever the
extension folder moves. Candidates: a single executable (Node.js single executable applications)
or an installer. Undecided: which, and code signing.

### D2. Store listing

Publish to Edge Add-ons / Chrome Web Store (unlisted or organization-only) so installs skip
Developer mode and Load unpacked. The native host still installs separately. Undecided: listing
visibility, and keeping the extension ID that the web demo and `externally_connectable` rely on.

### D3. npm package visibility

`@melchi45/wisenet-udp-discovery`'s package page returns 404 when signed out. Undecided: whether
the package should be public.

### D4. npm package API

The package ships no TypeScript types (`.d.ts`), and its root (`index.js`) is the CLI demo: a
`require()` of the package name starts a discovery run, so users must import
`/udpDiscovery` instead (README "Using the published npm package"). Undecided: whether to change
the root's behavior (breaking for anyone running it as a script), and adding an `exports` map.

## Security

### S1. Vulnerable dependencies of the player package

`npm audit --omit=dev` reports two, both coming through `@melchi45/rtsp-over-websocket`:

- `three@0.84.0` (pinned exactly): **high**, no fixed version in that range. The player uses it
  for its 3D fisheye views (`src/player/util/FishEye3D.ts`, `FishEye3DMulti.ts`), so it backs the
  Dewarp menu (window-ui SRS FR-6.14).
- `fast-xml-parser@5.11.1`: moderate (ReDoS-class), fixed in a newer 5.x.

Both are fixed in the player repository, then picked up here by a version bump. Undecided: whether
to upgrade `three` (a large jump in its API) or replace it, and how the Dewarp views are
re-verified on a real fisheye camera.

## Release

### R1. Release v1.3.5 and refresh the README milestones

PRs #49–#52 are merged but not released, and README's `### v1.3.4 (next release, ...)` heading and
`### Next` paragraph still describe v1.3.4 as unreleased. Undecided: whether to release what is
on `main` now, or wait for another item.
