# Roadmap

Open items, in the order of their release stages. Released and merged work is listed
in [README.md](README.md#milestones); per-feature specs live under [`docs/`](docs/).

Each item says what is undecided. When one is done, describe it in the README milestone it ships
in, set its row in the README table to ✅ Done with the release and pull request, and delete its
section here.

[Release stages](#release-stages) says in which order; the sections after it are grouped by area.
Every item here also has a row in README.md's [Planned (roadmap)](README.md#planned-roadmap) table:
add or change both together. IDs are never reused.

## Release stages

Decided by the owner on 2026-12-31: **a release comes when a stage is complete, not with each change.** Pull requests are merged as before and do not change the version; the
last one of a stage raises it (patch). A stage is complete when each of its items is done or was moved to another stage here. A security fix or a bug that makes the program
unusable does not wait.

"Device" means that it cannot be built or checked without one; those items need the owner.

| Stage | Goal | Items | Needs |
|---|---|---|---|
| **1. Recording complete** ✅ v1.5.20 | Save video and show later that it was not changed | F31 evidence files; F7 a range of Playback to a file | Events, set times, evidence files and a Playback range were not tried with a real camera |
| **2. Watching several cameras** (now) | More from the views with several cameras | F40 phase 4 (video analysis there); F42 the other layouts; F12 alerts with the window closed; F5 and F38 Playback | F12: how events are received. F38: device with several channels and recordings |
| **3. Seeing the state of a site** | Read only, nothing is changed on a device | F13 status dashboard; F16 NVR channels; F25 bandwidth per stream; F26 services and firmware; F14 NTP state | Device; an NVR for F16 |
| **4. Setting up devices** | Changes settings, each behind one confirmation flow | F1 network setup, first, as the others use its flow; F14 set the time; F23 video settings; F21 wizard; F18 backup and restore; F24 firmware; F27 certificates | A test camera that may be reconfigured |
| **5. Camera functions and AI** | What only some models can do | F6 PTZ; F22 focus and zoom; F40 phase 3 and F17 (the camera's own AI) | A PTZ camera, a motorized lens, a camera with AI analytics |
| **6. Reaching more people** | Installing and using it more easily | D1 installer; D2 store listing; D3 npm; F9 languages; F10 Firefox; F11 DPAPI or a master password; F32, F33 other programs | Decisions of the owner; a certificate for D1 |

Without a stage, until it is decided whether they are wanted: F35 (desktop app) and F41 phase 4 (recording with the window closed). Both make the PC program into something else.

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

Done: 2×2 and 3×3, page by page, Live only, a low-resolution stream per tile (SRS FR-2.18).

Measured on 2026-12-29 with real cameras in a normal window (Edge Canary 162, 20 logical cores, 60 s each): nine streams, 10 to 30 fps
and 320×240 to 1280×720, took 37 to 40% of one core and 870 MB in the browser, and 18 native host processes with about 1.1 GB. Since M9 there are two:
with five cameras on 2026-12-30 the hosts, with the one for discovery, took 183 MB in 3 processes (v1.5.8) instead of 594 MB in 10 (v1.5.6). In one of two runs at most 1.5% of
the frames were not shown; in the other, 35% on three channels of one camera (M8). A slower PC was not measured.

Nine streams again on 2026-12-30, 60 s, once per version (four channels of one camera and five other cameras): the hosts, with the one for
discovery, took 183 MB in 3 processes after v1.5.9 instead of 1132 MB in 19 (v1.5.6), the browser 981 MB instead of 977 MB, and both together 39%
of one core instead of 43%.

Done, v1.5.11: choosing the cameras to show.

Left: whether Playback joins it.

### F6. PTZ control

Pan/tilt/zoom and presets for PTZ cameras over SUNAPI; nothing in `src/shared-v2/` handles PTZ
today. Undecided: the control surface (overlay on the video or a Control panel tab), and which
PTZ models it is verified on. None of the cameras checked on 2026-12-29 has PTZ, so a PTZ camera is needed.

### F8. Wider discovery

Done, v1.5.12: ONVIF WS-Discovery in the extension, off by default (SRS FR-2.19). Since v1.5.15 other vendors' cameras are in the discovery list, with a badge.
Done, v1.5.14: search of an IP range, up to a /16, for networks that the broadcast doesn't reach (SRS FR-2.20).

Open: neither is tested with real cameras yet. The range search recognises a camera by its login demand on ports 80 and 443; check this on
several models, and on one without a password yet.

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

Done: **Remember the account** in Check devices and the connection card, encrypted with a key file, used by the batch check, Connect, the camera tour and
the 2×2 view ([`docs/saved-accounts/`](docs/saved-accounts/SRS.md)). A typed account goes first in the batch check; elsewhere the device's own does.
Optionally, the saved accounts are checked once after the browser starts. A line warns before saving for a device without HTTPS.

Open, needs a decision:

- Windows' own protection (DPAPI) in place of the key file, or a master password against programs that run as the same user.

### F12. Background event alerts

ONVIF event popups (window-ui SRS FR-12.9) show only while the window is open and playing that
camera. Alert on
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
the npm package (`wisenet-discover --mcp`); ⚙️ Settings copies the settings for the AI app, and the
server finds the token of the extension's local server by itself. The extension's local server has
the same over HTTP, at `/mcp` (MCP-1). Setup and limits:
[docs/mcp-server.md](docs/mcp-server.md).

All proposed steps (MCP-1 to MCP-7) are done. They are described in [docs/mcp-server.md](docs/mcp-server.md#roadmap-planned), with a table in
[README.md](README.md#mcp-server-roadmap-planned).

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

### F39. Tell AI apps about changed cameras

Requested by the owner. Done: the MCP server watches the discovered devices, by MAC address, for added, gone, another IP address, and
another name, port, protocol, subnet mask, gateway or password state. An AI app asks with the tool `list_changes`, or subscribes to the
event `device.change` (MCP events extension, SEP-3415, beta). The Node.js server's webhook (F33) gets the same changes. Setup and
limits: [docs/mcp-server.md](docs/mcp-server.md#changes-of-the-cameras). Changes from while
nothing was watching are told too, from a list in a file. For people without an AI app the extension shows a
desktop notification (SRS FR-12.14). Open:

- **Same serial number, another MAC address** (a replaced network board), and changed model or firmware. No discovery answer has them;
  the batch check (SRS FR-2.15) reads them after a login. Until then such a device is one "gone" and one "added".
- A check with real devices and with Claude Code's beta support for MCP events.

Not planned: `notifications/resources/updated`. The tool and the events cover it, and few apps act on it.

### F40. Video analysis

Requested by the owner. Connect to a camera and find people, vehicles, animals and bags in its picture; then zones, lines and rules (enters, stays,
too many, crosses) with entries in the event history. The PC does it, for any camera that plays; later also the camera's own AI boxes. Requirements
and design: [docs/video-analysis/SRS.md](docs/video-analysis/SRS.md), [docs/video-analysis/DESIGN.md](docs/video-analysis/DESIGN.md).

- Nothing leaves the PC and no picture is saved. No face recognition and no telling who a person is.
- Done, v1.5.15: phase 1, boxes and counts for one camera, on the PC's processor. The zip grew from 3 to 10 MB.
- Done, v1.5.16: phase 2, zones and lines with rules, told in the event history and as popups.
- Open: 3 the camera's own boxes (needs a camera with AI analytics), 4 multi-camera view; and a check on real cameras.

### F41. Recording to MP4 or MPEG-DASH

Requested by the owner. Settings per camera that can be reached, and video and audio are saved to a chosen folder. Today's Backup
(`backup.ts`, FR-9) writes an AVI file, which the player builds in memory until it ends, so it does not suit long recordings.

- **Settings**: on or off per saved camera, folder, profile, format, length of a file (10 minutes at first), days or GB to keep, audio.
- **MP4**: fragmented, one file per period, so a power cut costs seconds and not the file. The player already builds such pieces for its `<video>`
  (`mp4Generator.js`); its `mediaCallback` hands out the samples. The picture is not encoded again. G.711 and G.726 sound becomes AAC, as for playing.
- **MPEG-DASH**: the same samples as init files and `.m4s` files with a `manifest.mpd`. For streaming from a web server; a browser does not open an `.mpd`
  file by itself, so MP4 is the default.
- **Folder**: written by the native host, piece by piece, only below the folder that the user set, new files only. Cleaning up deletes only files that
  its own list has. It stops, with a notice, before the disk is full.
- **Audio is off at first**, with a hint: recording sound can be forbidden. In Korea, Article 25(5) of the Personal Information Protection Act forbids it to
  operators of fixed cameras in public places.

Done, v1.5.17: phase 1, MP4 of the live video that plays, with a Record button ([docs/recording/](docs/recording/SRS.md)). Old files are not deleted yet.
Phase 2, MPEG-DASH, with the same button.

Done, v1.5.18: of phase 3, several cameras: **Record** in the multi-camera view. v1.5.19: set times, and deleting old recordings after days or by size, off at first.
v1.5.19 also: phase 5, only on events: the camera's ONVIF events and met rules of F40, with the seconds before. Phase 4 is open.

Phases: 1. MP4 of the camera that plays, with a Record button. 2. MPEG-DASH. 3. Several cameras, schedule and clean-up, with the window open.
4. With the window closed: the native host connects by itself with the saved account (F11). 5. Start on an event or a rule of F40.

Undecided: whether phase 4 is wanted, since the PC then works as a recorder.

### F42. Layout buttons for the channel grid

Requested by the owner. **Done, v1.5.17**: while **Several channels** plays, 1×1, 2×2 and 3×3 in the bar below the video choose how many channels
are on a page (SRS FR-5.5 v3.57). The selected channel stays, channels that stay on the page play on, and the choice is remembered.

Decided while building: the buttons are below the video, where the bar is; 1×1 stays apart from Enlarge, which keeps the other streams; nine
streams at most, and no 3×3 in a window up to 600px wide or for a camera with four channels or fewer.

Not done: 1×2, 2×1, and one large channel with small ones beside it. Nine channels were not tried with a real camera.

## Maintenance

M1–M11 are done (see the README table).

### M12. Build without the DEP0190 warning

On Windows, `npm run build`, `npm start` and `npm run test:unit` print `[DEP0190] DeprecationWarning: Passing args to a child process with shell
option true can lead to security vulnerabilities`. It comes from `run()` in `scripts/build.js`, which starts `npx` through a shell there, because
`npx` is a `.cmd` file.

- No known risk today: the commands and arguments are fixed in the script, and nothing from outside goes into them. The build works; only a later
  Node.js version may refuse it.
- Plan: start `tsc` and `vite` from `node_modules` with the running Node.js (`process.execPath`), without `npx` and without a shell, on every system.
- Done when the three commands print no such warning on Windows, and the build gives the same files as before on Windows and Linux.

It changes no program that users get, so it belongs to no release stage and can be done at any time.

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

S1 is done (see the README table).
