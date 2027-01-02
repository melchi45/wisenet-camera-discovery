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
| **2. Watching several cameras** ✅ v1.5.21 | More from the views with several cameras | F42 the other layouts; F40 phase 4 (video analysis there); F12 alerts with the window closed | Not tried with real cameras |
| **3. Seeing the state of a site** ✅ v1.5.22 | Read only, nothing is changed on a device | F13 status dashboard; F16 channels of a recorder, Live; F25 bandwidth per stream; F14 clock and sync type (since v1.5.0) | Not tried with real devices, F16 not with a real recorder |
| **4. Setting up devices** (now) | Changes settings, each behind one confirmation flow | F1 network setup; F14 set the time ✅ v1.5.23, its confirmation is for the others too; F23 video settings ✅ v1.5.23; F21 wizard; F18 backup and restore ✅ v1.5.23 for time and video; F24 firmware; F27 certificates | A test camera that may be reconfigured |
| **5. Camera functions, recorders and AI** | What only some devices can do or tell | F6 PTZ; F22 focus and zoom; F40 phase 3 and F17 (the camera's own AI); from stage 3: F13 uptime and recording now, F16 recordings of a recorder, F26 services and released firmware, F5 and F38 Playback of several cameras or channels; F52 Live of other ONVIF cameras ✅ merged | A PTZ camera, a motorized lens, a camera with AI analytics, an NVR, a device with several channels and recordings; for F26 a list of released firmware; a camera of another vendor to check F52 |
| **6. Reaching more people** | Installing and using it more easily | D1 installer; D2 store listing; D3 npm; F9 languages; F10 Firefox; F11 DPAPI or a master password; F32, F33 other programs (F33 webhook ✅ merged); F56 phase 2, updating with a button | Decisions of the owner; a certificate for D1; a signing key for F56 |
| **7. Running a site** ✅ v1.5.24 | Keeping many cameras right, day by day | F56 phase 1, telling about a new version; F43 compatibility check, whose results help stages 2 to 5; F44 standard settings; F45 picture problems; F47 storage calculator; F48 outage history and reports; F51 floor plan; F53 installation checklist; F54 pixel density | Built with stand-ins; not tried with real cameras. The owner runs F43 on real ones |
| **8. Using recordings** ✅ v1.5.25 | Finding and passing on what was recorded | F46 recorded files; F49 search for people and vehicles; F50 copies with people hidden; F55 time-lapse; F63 unusual numbers of people and vehicles | Built with stand-ins; recordings of real cameras to judge F49, F50 and F63 |
| **9. Better video analysis** ✅ v1.5.23 | Faster, finds more, uses the graphics card, and tells others | In this order: F57 more found in crowds, and faster; F58 choice of the model; F59 graphics card; F61 results for AI apps; F60 the same person on several cameras. F64 went to stage 10, F63 to stage 8 | Built with a virtual camera; the owner's PC (NVIDIA RTX 2000 Ada) and cameras to measure |
| **10. Asking an AI about the cameras** ✅ v1.5.23 | Type a request; the answer comes from the pictures and data of the cameras | F65 the prompt panel, with `NN_Analysis` on this PC (and F64, the C++ program behind it); F66 a choice of other AI services | Not tried with real services, on Windows, with CUDA or with real cameras |

The numbers of the stages are not an order any more: 7 to 9 need no device to be built, so they can come before 5 and 6, and while stage 4
waits for a test camera.

Without a stage, until it is decided whether they are wanted: F35 (desktop app) and F41 phase 4 (recording with the window closed), which make the PC program into something else, and F67 (ways of walking, order of events), which needs data of real cameras.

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

Built, 1.5.21: motion and other events of chosen cameras as desktop notifications with the window closed ([docs/event-alerts/](docs/event-alerts/SRS.md)).
Left: a check with real cameras of the event names, of short events, and of accounts without administrator rights.

### F13. Device status dashboard

Done, v1.5.22: **Device status** (window-ui SRS FR-2.21) reads storage, recording setup and clock of the devices with a saved account every few minutes and shows problems first.

Open: uptime, and whether a device is recording now. The SUNAPI calls are not confirmed (`system.cgi` `systemlog` works on the TID-A800 and PNM-C32083RVQ, `sdcardstatus` on the same two).
Also the words that a broken storage tells: only `Active` was seen on a real device.

### F14. Time synchronization check

The batch check (window-ui SRS FR-2.15) shows each device's clock offset from the PC and its sync type. **Set time…** in it sets the NTP servers or the time of the PC after a
confirmation (FR-2.24, v1.5.23). It was built before F1, so **the confirmation of the other items of this stage is this one** (`settingsChange.ts`).

**Open: a check with a real device**, as the parameters come from other projects; the time zone and daylight saving; devices of which only the discovery is known.

### F16. NVR channels in the discovery views

Done, v1.5.22: a recorder's row opens to its channels, and a click plays one Live, also in the Star Topology (SRS FR-2.23). Play works for Device Type NVR, which it did not before.

**Open: a check with a real recorder** (answers, channel names, the RTSP address that the player makes), which channels have a camera, and Playback of its recordings.

### F17. AI metadata search in Playback

Find recording ranges by object attributes (person, vehicle, …); Playback search is by date and
event rule today, and Live already has "Show AI Bestshot". Undecided: supported models and the
SUNAPI search calls (not confirmed yet), and how results show on the timeline.

### F18. Device configuration backup and restore

Export a device's settings to a file and apply it again after a replacement or factory reset.
The PNM-C20000QB, PNM-C32083RVQ and TID-600R list `configbackup` and `configrestore` (not run). Undecided: which other models,
and restoring to a different model.

Check devices → **Back up…** does it for the settings that this program can change: NTP servers and video profiles (SRS FR-2.26, v1.5.23). It also finds a device that
took the place of another by address and model.

**Open: a check with a real device**, and the full backup of the devices, whose commands are not documented here.

### F21. New device setup wizard

When a factory-reset device is found, guide password → IP → time/NTP → video profile in one flow.
Builds on F1 and F14. Undecided: which steps are required, and skipping steps.

### F22. Focus and zoom assist

Remote focus/zoom for motorized-lens cameras, with a focus indicator, for installers aligning a
camera. `image.cgi` `focus` has view, set and control on the PNM-C32083RVQ (`SimpleFocus` in `attributes.cgi`); the TID-600R and
TID-A800 answer "not supported". Undecided: other models, and the focus indicator.

### F23. Batch video settings

Check devices → **Video settings…** changes codec, resolution, frame rate or bitrate of a profile, chosen by its name, on several cameras (SRS FR-2.25, merged, for the release of
stage 4). A camera that rejects a value is left as it is and shown.

**Open: a check with a real camera**; offering only what a camera can do; bitrate control, GOP length and WiseStream.

### F24. Firmware check and batch upgrade

Compare firmware versions, flag outdated devices, and upgrade selected ones. Undecided: where
firmware files come from, and recovery when an upgrade fails.

### F25. Network diagnostics

Done in v1.5.1: **Test network** in the "Check devices" dialog (SRS FR-2.16) shows whether the HTTP, HTTPS and RTSP ports answer, and the time to connect.

Done, v1.5.22: the bandwidth of each camera and channel, and of all together, in the views with several streams (SRS FR-2.22). Not compared with another measurement on a real camera yet.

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
([src/nodejs/README.md](src/nodejs/README.md#webhook-devices-added-and-gone)), and the extension sends
the same and camera events (window-ui SRS FR-12.18, merged, for the release of stage 6). Open:

- MQTT. Undecided: whether there is demand, as Home Assistant, Node-RED and n8n take webhooks.
- Results of the video analysis (met rules) and outages, as messages too.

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
- Done, v1.5.21: phase 4, the cameras of the multi-camera view take turns.
- Open: 3 the camera's own boxes (needs a camera with AI analytics); and a check on real cameras.
- Finding more, and a choice of models: F57 and F58.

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

### F43. Compatibility check with real cameras

Done, v1.5.24 (window-ui SRS FR-2.28). Open: a few seconds of live video, Playback, and a look at real reports. The owner runs it on real cameras; the saved files tell what to repair.

Most of stages 2 to 4 was tried with stand-ins only. A button in Check devices asks one camera, **read only**, for everything that this program uses and tells what works: which SUNAPI answers came, in which
form, which fields were missing, the profiles, the event stream, a snapshot, a few seconds of video.

- **Saved to a file that can be passed on**: model, firmware and the shape of the answers. IP and MAC addresses, serial number, names, accounts and pictures are left out, and the file is shown before it is saved.
- One login with the saved or typed account, no retry after a refusal. No setting is changed, so what the setting dialogs send is not tried; whether the camera describes those commands (`attributes.cgi`) is noted.

Undecided: which answers can hold personal data under other names.

### F44. Standard settings

Done, v1.5.24 (window-ui SRS FR-2.29), with one standard. Open: different standards for groups or models.

One set of settings for all cameras: NTP servers, and codec, resolution, frame rate and bitrate by profile name. Check devices shows which cameras differ, and sets those right with the confirmation of FR-2.24.
Builds on F18, whose file is per device. Undecided: different standards for groups or models.

### F45. Picture problems

Done, v1.5.24 (window-ui SRS FR-2.30), in the device status, while it is open. Open: real cameras by day and night, a second reference for the night, other channels than the first.

Finds cameras whose picture is black, blurred, frozen or turned to another place, from snapshots compared with a reference that the user accepted. Shown in Device status (F13). On the PC, no pictures leave it.
Undecided: thresholds, day and night, and how often a snapshot is taken.

### F46. Recorded files

Done, v1.5.25 (`docs/recording/` FR-12, FR-13).

A list of the recordings that this program made (F41), by camera and day, to play them, save a part, and check an evidence file (F31). The native host reads only its own list and the set folder.

### F47. Storage calculator

Done, v1.5.24 (window-ui SRS FR-2.27). Uses the bitrate that is set; the measured rate (F25) is open.

Days of recording that fit on a disk, or the disk that is needed, from the profiles that were read (F23) or the measured rate (F25), for all selected cameras and with hours per day.

### F48. Outage history and reports

Done, v1.5.24 (window-ui SRS FR-2.31): kept for 400 days, also with the window closed while the browser runs. Open: a report that is made by itself each week.

Keeps when a camera stopped and began to answer (F13, F39), and makes a weekly or monthly report: outages, availability, changed addresses. A gap in which nothing was watching is shown as such and not as an outage.

### F49. Search for people and vehicles

Done, v1.5.25 (`docs/video-analysis/` FR-11), for Live and for recordings that were made without the analysis.

Keeps what the video analysis (F40) found while it recorded: camera, time, class, zone or line. "When was someone here yesterday afternoon" lists the times, and a click plays the recording there (F46). On the PC,
without pictures of people in the index and without telling who someone is.

### F50. Copies with people hidden

Done, v1.5.25 (`docs/recording/` FR-14), encoded on the PC with WebCodecs. Vehicles can be hidden as a whole; number plates alone are not found.

Saves a part of a recording as a copy in which people are blurred, to pass it on. The original and its evidence file (F31) stay as they are, and the copy says that it was changed. **The analysis misses people**, so the user
looks through the result and adds areas by hand before it is saved.

### F51. Floor plan

Done, v1.5.24 (window-ui SRS FR-2.32). Any number of plans up to 100; exported in a file of their own, because of the pictures. Open: the direction a camera looks in.

Cameras placed on a picture of the building, colored by their state (F13); a click selects the camera and plays it. Kept with the saved devices, by MAC address, and exported with them.

### F52. Live of other ONVIF cameras

Merged, for the release of stage 5 (`docs/onvif-live/`): sign in, read the streams over ONVIF and play one in a window of its own. The native host makes the RTSP connection and gives the player what it expects, so the player needed no change.

Open: cameras of several vendors, a recording or the multi-camera view with them, a saved account (ONVIF tells no MAC address).

### F53. Installation checklist

Done, v1.5.24 (window-ui SRS FR-2.33). Open: own checklist items.

Per camera: view, focus, recording, time and network checked, by whom and when, with a note and the snapshot, in the installation report (F15). What the device check already knows is filled in.

### F54. Pixel density

Done, v1.5.24 (window-ui SRS FR-6.17), with the levels of IEC 62676-4:2025. Open: correcting the lens distortion.

The user marks something of a known size in the picture, such as a door, and sees how many pixels a meter there has, and whether that is enough to detect, recognize or identify a person or to read a number plate.

### F55. Time-lapse

Done, v1.5.25 (`docs/time-lapse/`): the native host takes the pictures, also with the window closed, and the page makes the video with WebCodecs.

A snapshot at set intervals, for days or months, and a short video of them. For building sites.

### F56. Update to a new version

Requested by the owner. **Step 1 is done** (window-ui SRS FR-12.17, v1.5.24). For an extension that was loaded unpacked, in Chrome and Edge:

1. **Tell**: ask GitHub for the latest release at most once a day, can be switched off; show the version, what is new and the download link. Works without the native host.
2. **Update with a button**: an extension can't write its own files, so the native host downloads the zip for this system, checks it, keeps the old folder, replaces the files, and the page calls `chrome.runtime.reload()`.
   If something fails, the old folder comes back. Only on a click, and not while something records.
3. With a store listing (D2) the browser updates the extension by itself; then only the native host is left.

- **Tried on 2027-01-01** with a small extension in Chromium 159 on Linux: after its files were replaced, `reload()` gave the new version and kept the ID. **Developer mode must be on**: without it the browser switched
  the extension off. Between replacing and reloading, new files run with the old manifest, so the two must follow each other at once. Not tried in Edge or on Windows.
- **Check**: GitHub tells a SHA-256 of each file, which finds a damaged download but not a stolen account. So phase 2 needs a signature: the owner makes the key and keeps it as a secret of the repository; the host has the public part.
- On Windows a running `wisenet-udp-host.exe` can't be overwritten; it has to be renamed first, or replaced by a second process.

Undecided: phase 2 before or after a store listing.

### F57. Find more in crowded and distant pictures

Requested by the owner: with many people or vehicles little is found. **Cause**: the whole picture is made 416 pixels wide for the smallest model, so what is small in it is gone. Measured on 2027-01-01, on one thread
of a cloud PC with ONNX Runtime for Python, confidence 50%: a photo of a motorway (1068×580), and nine pictures of a street in one (2304×1728), in which the same model finds 67 when each is analyzed alone.

| | Motorway | Street | Time |
|---|---|---|---|
| YOLOX-Nano, whole picture (**now**) | 3 | 12 | 0.03 s |
| the same, confidence 30% | 6 | 19 | 0.03 s |
| YOLOX-Tiny, whole picture | 5 | 8 | 0.07 s |
| YOLOX-S 640, whole picture | 12 | 24 | 0.24 s |
| **Nano, in 2×2 overlapping parts** | 11 | 48 | 0.09 to 0.16 s |
| Nano, in 3×2 parts | 15 | 62 | 0.13 to 0.17 s |
| Tiny, in 2×2 parts | 15 | 54 | 0.3 s |
| S, in 2×2 parts | 18 | 65 | 1.1 to 1.2 s |

**So parts help more than a larger model.** On the motorway the boxes of 2×2 with Nano and with S were looked at: all are on vehicles. The numbers are counts, not an accuracy; in the browser it is slower.

1. **Parts**, merged: 2×2 or 3×2 with overlap and the whole picture, as many as the PC can do (video-analysis FR-9). What stands still is not computed again (merged): 481 → 11 ms for a still picture, but nothing on a busy street. Open for busy pictures without a graphics card: a part of the parts in turns.
2. **Following in crowds**, weak boxes merged: they continue an object that is already known, but begin none. Open: positions are predicted. Fewer lost and doubled people in *enters*, *stays* and *crosses*.
3. **Graphics card**: F59.
4. A test set of the owner's cameras, to measure instead of guess.

People who hide each other stay hard: this helps for small ones first. Undecided: how much load is allowed (half of a core today), and the view of several cameras, which shares one model.

### F58. Choice of the analysis model

Requested by the owner. In the settings: **Fast** (YOLOX-Nano, now), **Balanced** and **Accurate**, with the measured time per picture on this PC and a warning when it is too slow; back to Fast when a model can't run.

**Done, v1.5.23**, with YOLOX-Tiny and YOLOX-S, downloaded on a click or from a file (video-analysis FR-8). Open: RF-DETR for a graphics card, own models of the user.

- Candidates, with licences that fit (Apache-2.0): YOLOX-Tiny (20 MB), YOLOX-S (36 MB), and RF-DETR Nano or Small with a graphics card. Not Ultralytics YOLO (AGPL-3.0). By F57's numbers Tiny alone gains little, so parts come first.
- Models differ in input and output, so each needs its own reader next to `detections.ts`; the rest of the analysis stays.
- **Undecided**: how a model gets to the PC. In the zip each one makes it larger for everybody; downloaded on a click it breaks "nothing is downloaded" (video-analysis FR-6) and needs a checksum; a file chosen by the user works
  without internet. And whether own models of the user are allowed.

### F59. Video analysis on the graphics card

Requested by the owner, with CUDA as a setting: **Automatic, Graphics card, Processor**, and which one is used now with its time per picture.

- **In the browser: WebGPU.** An extension can't call CUDA itself, but WebGPU uses the same NVIDIA card, also AMD and Intel ones, on Windows without installing anything. Falls back to the processor. **Done, v1.5.23** (video-analysis FR-9), not measured on a real card.
- **Through the native host: CUDA.** The npm package `onnxruntime-node` has CUDA ready-made for **Linux x64 only** (CUDA 12); on Windows it has DirectML and WebGPU. CUDA on Windows needs a build of its own. Pictures would go to the host over native messaging. Second step, only if WebGPU turns out too slow.
- A cloud PC has no graphics card, so speed is to be measured on the owner's PC; here only that it starts, falls back and finds the same.

### F60. The same person on several cameras

Requested by the owner: is someone on camera B the one who was on camera A? **Possible, as a likeness and not as an identity**: a second small model makes a list of numbers from the clothes and shape of each person, and
similar ones are suggested with a percentage.

**Done, v1.5.23** (video-analysis FR-10), with YoutuReID of the OpenCV Model Zoo (Apache 2.0, 29 MB) instead of OSNet. Open: a check with two real cameras, and whether a limit of 50% is right there.

- It fails with other clothes, uniforms, poor light and views from above, and is worse on cameras that it was not trained for. So it **suggests, and a person decides**; never an automatic rule.
- **This changes video-analysis FR-2**, which rules out comparing people between cameras. Off at first; no faces and no names; numbers are kept in memory for at most an hour and never leave the PC; a text says that a notice, consent or a
  legal ground can be needed (in Korea the Personal Information Protection Act). Faces stay ruled out: they are biometric data.

The licence of the model file allows the use; its makers don't name the training data.

### F61. Results of the video analysis for AI apps

Requested by the owner: hand the results to an AI app over MCP while it runs. **Possible**: the MCP server and its events exist (F37, F39).

**Done, v1.5.23**: the tool, which can also wait up to 25 s for the next met rule, so it follows with every AI app. Open: met rules as MCP events (beta).

- A tool `get_analysis`: what is seen now per camera, as counts and boxes with the time, and the last met rules; and an event when a rule is met. Text only, no pictures; those keep their own switch (snapshots, FR-12.16).
- Off at first, as the other results for AI apps. The page hands the numbers to the native host about once a second. An AI app asks or gets events; it is not a video stream.
- Only while the window analyzes.

### F62. Connect to the analysis server (`loitering_tracking`)

**Dropped by the owner on 2027-01-01**: it will not be used. Its first step (alerts in the event history, PR #200) was merged and taken out again the same day, before any release. The code is in the history of `main` if it is ever wanted.

### F63. Unusual behavior, with models from `NN_Analysis`

Done, v1.5.25 (`docs/video-analysis/` FR-12), for **unusual counts**: how many people and vehicles are usual at each hour, and a message when it is different. With statistics and not with a network, which was compared and was worse with up to 8 weeks of numbers
(DESIGN.md, "Usual times"). Open: numbers of real cameras; public holidays. Ways of walking and the order of events are F67.

### F64. A C++ program behind the extension (Edge and Chrome)

An extension can't load a DLL or start a program. There are three ways; the first is proposed.

| Way | For | Against |
|---|---|---|
| **Native messaging**: the browser starts the program and talks to it over stdin and stdout | Works in Edge and Chrome alike; no open port; CUDA and files are possible; the browser ends it with the connection | Has to be installed once on each PC; 1 MB at most from the program to the browser in one message, 64 MiB the other way |
| **WebAssembly**: the C++ code built into the extension with Emscripten | Nothing to install; the page already may run WebAssembly | No CUDA, no files, no sockets |
| **WebSocket server** on 127.0.0.1 | Also for other programs | Has to be started by somebody; every web page can reach it, so it needs the Origin and token checks of the local discovery server |

Checked on 2027-01-01 with a C++ program of 20 lines, linked with the library of `NN_Analysis`, and Chromium on Linux: a small network answered over native messaging. A message of 300 KB (a JPEG) came back in 1.7 ms, one of 11 MB (an unpacked
Full HD picture) in 68 ms. So pictures go as JPEG. **Not tried**: Edge on Windows, CUDA, WebAssembly.

Built with F65 in another way: the present host starts the program, so steps 1 and 2 were not needed. The first plan:

1. A program of its own beside `com.wisenet.ipinstaller`, e.g. `com.wisenet.analysis`, so that a crash there doesn't stop the discovery. Each message is a length of 4 bytes and JSON in UTF-8. **On Windows stdin and stdout must be set to binary
   (`_setmode`)**, or a byte 0x0A in the length breaks the connection; nothing else may be printed to stdout.
2. A manifest with the path of the program and the extension's ID in `allowed_origins`; the install scripts register it for both browsers (`HKCU\Software\Microsoft\Edge\NativeMessagingHosts` and the one of Chrome), as they do for the present host.
   An extension from the Edge store can have another ID, which then goes in there too (D2).
3. First command `hello`: version, and whether CUDA is there. Then `run` with numbers or a JPEG. The extension works as before without the program.
4. ⚙️ Settings → Video analysis shows whether it is installed.

Undecided: whether the small networks of F63 need it at all, as WebAssembly would do for them; a program is needed for CUDA. A CUDA build needs its DLLs beside it. Windows warns about a program without a signature (D1).

### F65. Ask an AI on this PC about the cameras (`NN_Analysis`)

Done, v1.5.23: [`docs/ai-requests/`](docs/ai-requests/SRS.md). Not tried on Windows, with a graphics card or with real cameras.

A panel in the right column takes a request in plain words, e.g. "which cameras show people", "tell me if somebody stays for more than 5 minutes", "is the person of camera A on another camera". It is shown when the analysis program of
[NN_Analysis](https://github.com/melchi45/NN_Analysis) (its milestone M8) is installed.

- **The way**: page → native host → `nn_mcp`, a C++ program that is an MCP server over stdin and stdout. The page is the MCP client; the host starts the program and passes the lines on. So F64 needs no second registration in the browser.
- **The program stands at a fixed place** (`nn-analysis` in the data folder of the host). The page can't name a program to start: otherwise a fault in the page could start any.
- **What is sent**: the request and, for each camera shown, a JPEG and JSON with what the video analysis found (boxes, tracks and, with F60 on, the vectors of clothes and shape). Nothing leaves the PC.
- **Requests that go on** (staying, the same person) are sent again every 2 seconds with new pictures until **Stop** or until the window closes.
- **The answer**: text in the panel, boxes at the video, and an entry in the event history when something new is found.
- Needs the video analysis for boxes; without it `nn_mcp` looks itself, if built with ONNX.
- **Sentences** (v1.5.24): what is no search, count or watch goes to the tool `ask` of `nn_mcp` (`--chat tools.ckpt`), which calculates and tells what it can do. Needs `nn_mcp` 0.1.1. CI asks the published program, on Linux and Windows.

### F66. Ask another AI service

Done, v1.5.23, tested with a stand-in only: no real service was asked, as that needs a key.

The same panel with a choice of who answers. What is possible (looked up on 2027-01-01):

| Service | Possible | How |
|---|---|---|
| Claude | yes | Messages API, pictures as input; a key of the user |
| Gemini | yes | its interface in the format of OpenAI; a key of the user |
| ChatGPT | yes | Chat Completions; a key of the user |
| Muse (Meta) | yes | Meta Model API, in the formats of OpenAI and Anthropic; a key of the user |
| Copilot | not directly | There is no address to call with a key: the SDK of GitHub drives the Copilot program on the PC, and Microsoft 365 Copilot needs a licence and a sign-in of the company. It can use this program's MCP server already |
| others in the format of OpenAI (also local ones) | yes | address, key and model |

- **Pictures of the cameras leave the PC.** So: off at first, a notice with the name of the service before the first picture, a small picture (1024 pixels at most), and the number of pictures is shown.
- The key stays in the memory of the window. Requests that go on are only for `NN_Analysis`: each picture costs money elsewhere.
- No service can be tested without a key; the tests use a stand-in.

### F67. Ways of walking, and the order of events

From F63. The owner's [NN_Analysis](https://github.com/melchi45/NN_Analysis) trains perceptrons and language models in C++ (with CUDA). It has no image layers, so it can't find people in pictures, but it can learn from what the analysis found:

- **Ways of walking**: from the points of a track: passes, waits, wanders, runs. Needs labelled tracks of real cameras.
- **Order of events**: its small GPT on codes such as "Gate enters, 14:00", to tell sequences that never came before. Needs months of events.

Trained there, a file of weights here; such small networks need no ONNX Runtime. Undecided: whether it is wanted, as it judges people by how they move; the file format; and whether rules such as "stays longer than" (FR-3) do the first one as well.

## Maintenance

M1–M13 are done (see the README table).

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
