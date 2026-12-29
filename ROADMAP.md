# Roadmap

Open items that are known but not yet scheduled or decided. Released and merged work is listed
in [README.md](README.md#milestones); per-feature specs live under [`docs/`](docs/).

Each item says what is undecided. When one is done, describe it in the README milestone it ships
in, set its row in the README table to ✅ Done with the release and pull request, and delete its
section here.

Items are grouped by area and ordered by suggested priority within each group. None is scheduled.
Every item here also has a row in README.md's [Planned (roadmap)](README.md#planned-roadmap) table:
add or change both together. IDs are never reused.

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

### F5. Multi-camera view

Done: 2×2, page by page, Live only, a low-resolution stream per tile (SRS FR-2.18). Checked with five real
cameras on 2026-12-29. Four 640×480 streams (15 fps profiles) beside the page's own player took about 40% of one CPU core and
950 MB for the whole headless browser.

Left: dropped frames (up to 38% in that headless browser; to be measured in a normal window), then 3×3; choosing single cameras;
whether Playback joins it.

### F6. PTZ control

Pan/tilt/zoom and presets for PTZ cameras over SUNAPI; nothing in `src/shared-v2/` handles PTZ
today. Undecided: the control surface (overlay on the video or a Control panel tab), and which
PTZ models it is verified on. None of the cameras checked on 2026-12-29 has PTZ, so a PTZ camera is needed.

### F7. Export a playback range

Save a range picked on the Playback timeline to a file. Undecided: how much of this the existing
backup flow (`src/shared-v2/modules/backup.ts`) already covers, and the file format.

### F8. Wider discovery

- ONVIF WS-Discovery, so devices from other vendors show in the same list.
- Discovery across subnets by an IP range, where the broadcast doesn't reach.

Undecided: whether non-Hanwha devices are in scope at all, and how the list marks which protocol
found a device.

### F9. UI languages, phase 2

Phase 1 (v1.4.0, `docs/i18n-component/`) added ⚙️ Settings → Language (Auto + 20 languages) and
translated the header, toolbar, connection card, device summary, Control tab names and the Settings
dialog. Phase 2 so far added the rest of the page, including the log panels' controls, the calendar and
the message dialogs. Still open:

- Event names and event toasts, which show what the camera sends.
- Right-to-left languages (Arabic, Hebrew): the split layout would need mirroring first.

Undecided: whether log panel lines and device messages are ever translated; native-speaker review of
the 18 machine-written tables; and which RTL languages are worth the layout work.

### F10. Firefox extension

`manifest.json` has no `browser_specific_settings`, so the extension is Chrome/Edge only. Firefox
supports MV3 extensions and native messaging; today Firefox users get only the web demo through
the local WebSocket discovery server. Undecided: whether there is demand, and extending the native
host install scripts to register with Firefox.

### F11. Optional saved device credentials

Save the user name and password of a device after **Check devices** (window-ui SRS FR-2.15) logged in to it, encrypted, so that
they need not be typed again. Requested by the owner. Today nothing is stored, by design (SRS FR-2.13, FR-4.12.4).

Feasible: the batch check needs the native host anyway, and Node.js has the encryption built in.

- **Encryption, suggested: a key file.** The native host creates a random 256-bit key in the user's own folder (outside the
  extension folder, so an update keeps it; readable by that user only) and encrypts with AES-256-GCM. The encrypted data is in
  `chrome.storage.local`, the key is not: a copied browser profile alone is useless. The host encrypts and decrypts;
  the key itself never goes to the browser.
- **What it does not protect against:** a program that runs as the same Windows/macOS/Linux user can read both parts. A
  master password would, but has to be typed once per browser session; possible as an option later. A key kept in the browser
  (WebCrypto, IndexedDB) is simpler, but lies in the same profile as the data.
- **Off by default**: a "Remember the account" checkbox in the dialog. Only devices that answered OK are saved, never one that
  answered 401 or 490.
- **Per device, by MAC address**, not by IP: another device at that address must not get the login. Without a MAC nothing is saved.
- **Use**: the batch check, a row's Connect, the camera tour and the 2×2 view take the saved account of each device, so cameras with
  different passwords work together. A typed account goes first.
- **A saved account that is refused is tried once**, then marked and not used again until a new one works: repeated
  attempts lock the device's account.
- **Removing**: per device and all at once, in Saved devices. Removing the extension deletes the data. When the key file is lost, the
  accounts have to be typed again.
- **Never** in the CSV files, the installation report, the exported device list, the logs, the local WebSocket server or the MCP
  server; the new host commands are reachable from the extension only.

Undecided: whether Windows' own protection (DPAPI) is worth it in place of a file; a warning for devices without HTTPS; and whether
Connect may save an account too, or only the batch check. Needs a spec under `docs/` first. The web page without the extension
does not get it.

### F12. Background event alerts

ONVIF event popups (window-ui SRS FR-12.9) show only while the window is open and playing that
camera. Needs the `notifications` permission added back to `manifest.json` (removed as unused). Alert on
events (motion, fire detection, …) from chosen devices as desktop notifications, with the window
closed. Undecided: how events are received in the background (the SUNAPI event subscription to use
is not confirmed yet), and a limit on the number of devices.

### F13. Device status dashboard

Storage state, recording state and uptime per device, refreshed. The batch check (window-ui SRS FR-2.15) already reads
storage and the recording setup, once. Undecided: the SUNAPI calls for uptime and for whether a device is recording now
(not confirmed yet; `system.cgi` `systemlog` works on the TID-A800 and PNM-C32083RVQ, `sdcardstatus` on the same two),
and the refresh interval.

### F14. Time synchronization check

The batch check (window-ui SRS FR-2.15) shows each device's clock offset from the PC and its sync type. Open: setting the
time or NTP (a settings change, so it needs F1's confirmation flow).

### F15. Installation report

Done in v1.4.1: a printable HTML report of the discovery list (SRS FR-2.14), with model, firmware and serial
number for devices connected while the page was open. The batch check (FR-2.15) fills in
those details for many devices at once. Open: one snapshot per device. `video.cgi?msubmenu=snapshot&action=view`
returns a JPEG on the PNM-C20000QB, PNM-C32083RVQ (both about 2.5 s) and TID-600R (0.2 s).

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
The PNM-C20000QB, PNM-C32083RVQ and TID-600R list `configbackup` and `configrestore` (not run). Undecided: which other models,
and restoring to a different model.

### F21. New device setup wizard

When a factory-reset device is found, guide password → IP → time/NTP → video profile in one flow.
Builds on F1 and F14. Undecided: which steps are required, and skipping steps.

### F22. Focus and zoom assist

Remote focus/zoom for motorized-lens cameras, with a focus indicator, for installers aligning a
camera. `image.cgi` `focus` has view, set and control on the PNM-C32083RVQ (`SimpleFocus` in `attributes.cgi`); the TID-600R and
TID-A800 answer "not supported". Undecided: other models, and the focus indicator.

### F23. Batch video settings

Apply codec, resolution, bitrate and frame rate to several cameras at once; today a profile is only
selected, not changed. Undecided: which settings, and handling devices that reject a value.

### F24. Firmware check and batch upgrade

Compare firmware versions, flag outdated devices, and upgrade selected ones. Undecided: where
firmware files come from, and recovery when an upgrade fails.

### F25. Network diagnostics

Done in v1.5.1: **Test network** in the "Check devices" dialog (SRS FR-2.16) shows whether the HTTP, HTTPS and RTSP
ports answer, and the time to connect. Open: bandwidth per stream, from the player's existing statistics
(Drops, Latency, …), which needs real cameras.

### F26. Security check report

Done in v1.5.1, in the discovery list and the installation report (SRS FR-2.12, FR-2.14): no password set,
unencrypted web access, and firmware older than the same model in the list. Open:

- Services that could be off (needs a login, and a list of which ones matter).
- Outdated firmware against the released versions (needs a source for them).

Default passwords are not tried: failed logins lock the device's account.

### F27. Camera certificate management

Install a trusted certificate on the camera, which fixes at the source the self-signed certificate
problem PR #49 works around on the web demo. `security.cgi` `ssl` can be read on the TID-600R, TID-A800 and PNM-C32083RVQ, and the
last one lists `install` (not run). Undecided: other models, and where certificates come from.

### F31. Evidence export

Exported video carries a hash and the device/time details, so tampering can be checked. Extends F7.
Undecided: hash algorithm, and the metadata format.

### F32. Wider local API

The local WebSocket discovery server sends discovery results only. Add device status and events
for other programs. Undecided: message schema and access control (it reuses the server's
origin/token checks).

### F33. Forward events and discovery changes

Done: the Node.js example server POSTs added, gone and re-addressed devices to `WEBHOOK_URL`
([src/nodejs/README.md](src/nodejs/README.md#webhook-devices-added-and-gone)). Open:

- Camera events (needs F12's background reception).
- The same from the extension's native host, and MQTT. Undecided: whether there is demand.

### F35. Desktop app

Ship one installable app (for example Electron) instead of the extension plus native host, with no
Node.js install or host registration. An alternative to D1: one of the two is chosen. Undecided:
which, and what happens to the extension and the web demo.

### F37. MCP server for the discovered cameras

Done: a read-only MCP server on stdio with `list_devices`, `get_device` and `discover_devices`, in the native host (`--mcp`) and
the npm package (`wisenet-discover --mcp`); ⚙️ Settings copies the settings for the AI app. Setup and limits:
[native-host/README.md](src/chrome-extension/native-host/README.md#mcp-server-for-ai-apps). Open:

- Model, firmware, storage and recording setup. They need a login; passwords are not stored (F11) and should not pass through
  an AI chat. Possible: give the results of the last batch check (SRS FR-2.15).
- HTTP on the local server's port, for apps that can't start a program. Undecided: whether there is demand.

### F38. Multi-channel playback

Show the channels of a multi-channel device together in the video panel, with one set of controls.

Done: Live (SRS FR-5.5). Four channels on a page, one selected for the controls, one enlarged with its large picture. Checked on a
PNM-C32083RVQ: four 640×480 streams took about a third of one CPU core and 850 MB for the whole headless browser.

Left: **Playback of the same moment on several channels.** Plan:

- One timeline with a row per channel; one Selected Time, and one Play, Pause, speed and step for all of them.
- A channel without a recording at that time says so and waits for the others.
- Not exact to the frame: each channel is a stream of its own. How far they drift has to be measured, and corrected by a new seek.
- How many Playback sessions a device allows at once. One more is refused with RTSP 503.

It needs a multi-channel device with recordings; none of the cameras checked on 2026-12-29 has them. Undecided: whether NVR channels
join (an NVR's Live URL has no choice of profile, F16), and Dewarp in the grid.

## Maintenance

Nothing open: M1–M7 are done (see the README table).

## Distribution

### D1. Native host without a separate Node.js install

Done for Windows in v1.4.0: a second release zip has the host as one executable (Node.js single
executable applications, `scripts/build-native-host-exe.js`). Open:

- **Code signing.** The executable is unsigned; Windows or an antivirus may warn about it or block it. Needs a certificate.
- **Installer.** Registering is a double-click on Windows from v1.4.1 (`install-host.cmd`), but it must be
  repeated whenever the extension folder moves, and Load unpacked stays a manual step.
- **macOS.** Not built: a changed binary has to be signed again to run there. Node.js stays necessary.

### D2. Store listing

Publish to Edge Add-ons / Chrome Web Store (unlisted or organization-only) so installs skip
Developer mode and Load unpacked. The native host still installs separately. The listing has to
justify `host_permissions: <all_urls>`: cameras sit at arbitrary addresses the user types in, and
match patterns can't express private address ranges, so it can't be narrowed. Undecided: listing
visibility, and keeping the extension ID that the web demo and `externally_connectable` rely on.

### D3. npm package visibility

`@melchi45/wisenet-udp-discovery`'s package page returns 404 when signed out. Undecided: whether
the package should be public.

## Security

### S1. Vulnerable dependencies of the player package

`fast-xml-parser` is done: the published player 1.1.21 already contains a fixed version, and
`package-lock.json` no longer pins the vulnerable 5.11.1. Open:

- `three@0.84.0` (**high**, GHSA-fq6p-x6j3-cmmq: denial of service in parsing `rgb()`/`hsl()` color
  strings, fixed in 0.125.0). `npm audit` here **no longer reports it**, because since 1.1.21 it is a
  devDependency of the player, but its code is still bundled into `rtsp-over-websocket.esm.js` and so
  ships in the extension. Only `Fisheye3D` and `Fisheye3DMulti` (`src/player/util/`) use it; neither
  the player nor this page creates them. The Dewarp menu (window-ui SRS FR-6.14) draws with its own
  `FisheyeDewarpView`, without `three`.

To be fixed in the player repository, then picked up here by a version bump. Undecided: whether to
remove the two classes, and `three` with them (they are exported, so another user of the package
could depend on them), or to upgrade `three` (a large jump in its API).
