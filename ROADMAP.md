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

### F9. UI languages (Korean first), with a language setting

All UI text is English and fixed; nothing uses `chrome.i18n` or `_locales`. The ⚙️ Settings
dialog has no language choice either: its sections are the log archive, log panel limits, ONVIF
event popups, and (extension only) the local WebSocket discovery server, browser startup and
camera certificate.

- Translate the UI text, Korean first.
- Add a **Language** section to ⚙️ Settings (`src/component/settings-dashboard/`): *Auto (browser
  language)*, English, 한국어, saved like the other settings, applied without reopening the window
  if possible.

Undecided: which languages; whether the extension, the web demo and the Node.js example page share
one mechanism (`chrome.i18n` exists only in the extension, so a page-side string table is likely);
whether log panel lines and device messages are translated or stay English; and how the Playwright
equivalence tests, which match English text, pin the language.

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

### F12. Background event alerts

ONVIF event popups (window-ui SRS FR-12.9) show only while the window is open and playing that
camera. The extension already requests the `notifications` permission and doesn't use it. Alert on
events (motion, fire detection, …) from chosen devices as desktop notifications, with the window
closed. Undecided: how events are received in the background (the SUNAPI event subscription to use
is not confirmed yet), and a limit on the number of devices.

### F13. Device status dashboard

Storage (SD/HDD) state, recording state and uptime per device. Only `system.cgi?msubmenu=deviceinfo`
is read today. Overlaps F4; design them together. Undecided: the SUNAPI calls (not confirmed yet),
and the refresh interval.

### F14. Time synchronization check

Show each device's clock offset from the PC and whether NTP is set. Playback already works in the
device's wall clock, so reading device time exists. A wrong clock breaks recording search on site.
Undecided: show only, or also set time/NTP (a settings change, so it needs F1's confirmation flow).

### F15. Installation report

One HTML/PDF report with each device's model, IP, MAC, firmware and one snapshot, built from the
existing Capture plus F2 and F4. Undecided: format, snapshot size, and the report template.

### F16. NVR channels in the discovery views

Expand an NVR in the table and Star Topology to its channels and play one directly; today the
channel is typed in the Control panel (`#channel`). Undecided: when channel data is read (on
connect or on expand), and credentials for it.

### F17. AI metadata search in Playback

Find recording ranges by object attributes (person, vehicle, …); Playback search is by date and
event rule today, and Live already has "Show AI Bestshot". Undecided: supported models and the
SUNAPI search calls (not confirmed yet), and how results show on the timeline.

### F18. Device configuration backup and restore

Export a device's settings to a file and apply it again after a replacement or factory reset.
Undecided: SUNAPI support (not confirmed yet), and restoring to a different model.

### F19. Device favorites and groups

Group devices by site with notes, and keep devices that discovery can't reach (other subnets) in
the list. Only "recent devices" (IP/port) exists today. Undecided: storage (browser or an exported
file), and the link to F8's IP-range scan.

### F20. Player keyboard shortcuts

Play/pause (Space), step back/forward in Playback (←/→), fullscreen (F). Undecided: key bindings,
and conflicts while a text field has focus.

### F21. New device setup wizard

When a factory-reset device is found, guide password → IP → time/NTP → video profile in one flow.
Builds on F1 and F14. Undecided: which steps are required, and skipping steps.

### F22. Focus and zoom assist

Remote focus/zoom for motorized-lens cameras, with a focus indicator, for installers aligning a
camera. Undecided: supported models and SUNAPI calls (not confirmed yet).

### F23. Batch video settings

Apply codec, resolution, bitrate and frame rate to several cameras at once; today a profile is only
selected, not changed. Undecided: which settings, and handling devices that reject a value.

### F24. Firmware check and batch upgrade

Compare firmware versions, flag outdated devices, and upgrade selected ones. Undecided: where
firmware files come from, and recovery when an upgrade fails.

### F25. Network diagnostics

Per device: response time, reachability of HTTP/HTTPS/RTSP ports, and bandwidth per stream, using
the player's existing statistics (Drops, Latency, …). Undecided: which checks run from the page and
which need the native host.

### F26. Security check report

Per device: default password, HTTP-only access, outdated firmware, services that could be off.
Undecided: the check list, and how results are graded.

### F27. Camera certificate management

Install a trusted certificate on the camera, which fixes at the source the self-signed certificate
problem PR #49 works around on the web demo. Undecided: SUNAPI support (not confirmed yet), and
where certificates come from.

### F28. Event history and export

Keep the events that popups show only briefly as per-device history, searchable and exportable as
CSV, reusing the log archive (`src/component/log-archive/`). Undecided: retention, and whether it
needs F12's background reception.

### F29. Camera tour

Cycle through chosen cameras at an interval; a lighter alternative to F5. Undecided: interval and
stream profile.

### F30. Playback bookmarks

Mark points in a recording with a note, list them and export the list. Undecided: storage, and
whether bookmarks are shared between PCs.

### F31. Evidence export

Exported video carries a hash and the device/time details, so tampering can be checked. Extends F7.
Undecided: hash algorithm, and the metadata format.

### F32. Wider local API

The local WebSocket discovery server sends discovery results only. Add device status and events
for other programs. Undecided: message schema and access control (it reuses the server's
origin/token checks).

### F33. Forward events and discovery changes

Send events and device added/gone to a webhook or MQTT, for home automation and IoT systems.
Undecided: which side sends (native host or Node.js server), and retries.

### F34. Command-line tool

The npm package has no `bin`. Add one, for example `npx wisenet-discover --json` / `--csv`, for
scripts and CI. Fits with D4.

### F35. Desktop app

Ship one installable app (for example Electron) instead of the extension plus native host, with no
Node.js install or host registration. An alternative to D1: one of the two is chosen. Undecided:
which, and what happens to the extension and the web demo.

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

### M5. Stricter type checking and a linter

`tsconfig.base.json` has `"strict": false`, and there is no ESLint/Prettier config. `MEMORY.md`
records many latent bugs from the jQuery-era code. Undecided: all at once or folder by folder
(easier after M1).

### M6. Windows CI and native host tests

CI runs on `ubuntu-latest` only, so the Windows path most users take (`install-host.ps1`, the `.bat`
launcher, registry registration) is never run. Undecided: how much runs on `windows-latest`, and
whether it joins M2.

### M7. Automated dependency updates

There is no `.github/dependabot.yml`; the last security bumps (#42) were manual. Undecided:
Dependabot or Renovate, grouping, and the private GitHub Packages dependency.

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

### D5. Native host uninstall script

`install-host.ps1`/`install-host.sh` exist, but nothing removes the registration: the registry
entries and the manifest under `%LOCALAPPDATA%` stay. Undecided: remove for both Chrome and Edge,
and whether the extension's removal points to it.

### D6. Supported Node.js versions

No `engines` field in `package.json`; the Node.js package README says Node.js 12+, while CI runs
Node 22 only. Undecided: the lowest supported version (current LTS?), and a CI matrix.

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

### S2. Narrower extension permissions

`manifest.json` requests `clipboardRead` and `notifications`, and no code uses either (the token
copy uses `navigator.clipboard.writeText`, which needs no permission). `host_permissions` is
`<all_urls>`. Store review (D2) looks at both. Undecided: whether `<all_urls>` can be narrowed, since
camera addresses are arbitrary; and `notifications` stays if F12 is picked up.

## Release

### R1. Release v1.3.5 and refresh the README milestones

PRs #49–#52 are merged but not released, and README's `### v1.3.4 (next release, ...)` heading and
`### Next` paragraph still describe v1.3.4 as unreleased. Undecided: whether to release what is
on `main` now, or wait for another item.
