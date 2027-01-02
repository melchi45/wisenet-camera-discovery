# Hanwha WiseNet IP Camera Discover with Chrome Extension App for Chrome and Chromium Edge Browser
==========================

[![Hanwha Vision License](https://img.shields.io/badge/license-Hanwha%20Vision%20Software%20License%201.0-blue.svg?style=flat)](LICENSE.txt)

Three ways to use it, no build needed:

* **Chrome/Edge extension**: download the zip from the latest Release →
  [Install the extension from a GitHub Release](#install-the-extension-from-a-github-release-chrome--edge)
* **Web demo in the browser**: the repository's Deployments (`github-pages`) →
  [Web demo](#web-demo-httpsmelchi45githubiowisenet-camera-discovery)
* **Node.js package** for your own programs: the repository's Packages →
  [Using the published npm package](#using-the-published-npm-package-github-packages)

## Install the extension from a GitHub Release (Chrome / Edge)

This extension isn't published on the Chrome Web Store (or Edge Add-ons). Every release on the
[Releases page](https://github.com/melchi45/wisenet-camera-discovery/releases) carries a ready-built
zip of it, which you load in the browser's developer mode. No build, no Node.js project setup.

**What you need**

* Chrome or Microsoft Edge (desktop, Windows/macOS/Linux).
* [Node.js](https://nodejs.org/) 22 or later in `PATH`, for the native messaging host that sends the UDP
  discovery broadcast (step 5). Without it the window opens, but discovery finds nothing. **Not needed on
  Windows with the `-windows.zip`** (from v1.4.0), which has Node.js inside.
* A PC on the same LAN segment as the cameras/NVRs (UDP broadcast does not cross routers).

### 1. Download the zip

Open the [latest release](https://github.com/melchi45/wisenet-camera-discovery/releases/latest) and,
under **Assets**, download one of these. The two "Source code" archives are the repository sources, not
the extension.

| File | For |
|---|---|
| `wisenet-camera-ip-installer-extension-<version>-windows.zip` | Windows, without installing Node.js. Larger (about 40 MB). From v1.4.0 |
| `wisenet-camera-ip-installer-extension-<version>.zip` | Windows, macOS and Linux with Node.js installed |

The Windows zip's `wisenet-udp-host.exe` is not code-signed, so Windows or an antivirus may warn about it or
block it. In that case use the other zip.

![Release v1.3.4 with the extension zip under Assets](docs/images/install-1-release-assets.png)

### 2. Extract it to a folder you keep

Extract the zip (Windows: right-click → **Extract All…**) to a folder that stays where it is, for
example `C:\WisenetIPInstaller\1.3.4\`. The browser loads the extension from that folder every time
it starts, and the native host registered in step 5 runs from its `native-host\` subfolder, so
**don't extract into Downloads and delete it afterwards**.

The extracted folder must directly contain `manifest.json`:

```text
C:\WisenetIPInstaller\1.3.4\
├── manifest.json      ← the folder to select in step 4
├── background.js
├── window.html
├── window.js
├── css\  external-lib\  icons\  scripts\
└── native-host\       ← install-host.ps1 / install-host.sh (step 5)
```

If you see a single folder inside instead, go one level down: select the folder that holds
`manifest.json`.

### 3. Turn on Developer mode

Open the extensions page: type `edge://extensions` (Edge) or `chrome://extensions` (Chrome) in the
address bar. Turn on **Developer mode**: bottom-left in Edge, top-right in Chrome.

![Edge extensions page with the Developer mode toggle highlighted](docs/images/install-2-edge-developer-mode.png)

### 4. Load unpacked

With Developer mode on, **Load unpacked** appears. Click it and select the folder from step 2 (the
one with `manifest.json`).

| Edge | Chrome |
|---|---|
| ![Edge: Load unpacked under Developer options](docs/images/install-3-edge-load-unpacked.png) | ![Chrome: Load unpacked in the toolbar under the header](docs/images/install-3-chrome-load-unpacked.png) |

The card **Wisenet Camera/NVR Player Extension with IP Installer** appears with the release version
and the ID `ihcdpceodailngfjicepeliafblopphg`. The ID is the same on every PC (the `key` in
`manifest.json` fixes it), so the command in step 5 can be copied as is.

![Edge: the loaded extension card with its ID highlighted](docs/images/install-4-edge-loaded.png)

Pin the extension from the toolbar's puzzle-piece (Extensions) menu so its icon stays visible.

### 5. Register the native messaging host (once per PC)

Manifest V3 extensions can't send UDP themselves, so discovery runs in a small program that
the browser starts on the extension's behalf. Register it once from the `native-host` folder inside
the folder from step 2:

**Windows** (no administrator rights needed: it writes to the current user's registry): double-click
**`install-host.cmd`**. A window shows what was registered; press any key to close it. If Windows shows a
security warning because the file came from the internet, check that it is the one you extracted from this
project's release and choose **Run**. In v1.4.0 and older, which have no `.cmd`, run this in PowerShell:

```powershell
cd C:\WisenetIPInstaller\1.5.20\native-host
powershell -ExecutionPolicy Bypass -File install-host.ps1 ihcdpceodailngfjicepeliafblopphg
```

**macOS / Linux** (the ID can be left out from v1.4.1)

```sh
cd ~/WisenetIPInstaller/1.5.20/native-host
sh install-host.sh ihcdpceodailngfjicepeliafblopphg
```

The script registers the host for **both** Chrome and Edge. With the
`-windows.zip` it registers the `.exe`; otherwise it prints a warning if `node` isn't in `PATH`: install
Node.js and run it again.

### 6. Restart the browser and open the window

**Quit the browser completely** (every window, plus any background instance in the system tray),
because a browser reads native host registrations only when it starts. Then click the extension's
toolbar icon: the installer window opens and the discovery list fills as devices answer. See
[Main GUI](#main-gui) for what to do next.

If the list stays empty:

* Check that `node -v` works in a new terminal (not needed with the `-windows.zip`).
* Re-run step 5, then restart the browser fully again. In Edge, `Get-Process msedge` in PowerShell
  should come back empty before you start it again.
* Check that the PC and the cameras are on the same subnet, and that a firewall isn't blocking UDP
  ports `7701`/`7711`.
* More: [src/chrome-extension/native-host/README.md](src/chrome-extension/native-host/README.md).

### Updating to a new release

Extract the new zip to a new folder (for example `C:\WisenetIPInstaller\1.5.20\`), then on the
extensions page click **Remove** on the old card and **Load unpacked** the new folder. Because the
native host's registration points into the extension folder, run step 5 again from the new
folder's `native-host`, restart the browser, and then delete the old folder.

**Remove** also deletes what the extension has saved in the browser: settings, saved devices and playback
bookmarks. To keep them, don't remove it. Close the browser completely, replace the contents of the
current folder with the new zip's, and start the browser again; the extension and the native host stay
registered. If you do remove it, use **Export list** in Saved devices first and **Import list** after.
Bookmarks can be exported as CSV but not imported.

### Uninstalling

1. On the extensions page, click **Remove** on the extension's card.
2. Remove the native host registration from the `native-host` folder used in step 5:

   **Windows**: double-click `uninstall-host.cmd`, or in PowerShell:

   ```powershell
   powershell -ExecutionPolicy Bypass -File uninstall-host.ps1
   ```

   **macOS / Linux**

   ```sh
   sh uninstall-host.sh
   ```

   It deletes the host's registry entries (Windows) or manifest files (macOS/Linux) for both
   Chrome and Edge, and nothing else. Running it again is harmless.
3. Delete the folder from step 2.

### Building from source instead

To run your own build rather than a release: `npm install && npm run build` (see [Build](#build)),
then **Load unpacked** → **`dist/chrome-extension`** (not the repository root), and register the
native host from `dist/chrome-extension/native-host/` as in step 5. **After changing anything under
`src/`**, re-run `npm run build` and click **Reload** on the extension's card to pick up the change.

## Web demo: https://melchi45.github.io/wisenet-camera-discovery/

The window UI is also published to GitHub Pages on every push to `main`
(`.github/workflows/pages.yml`). It's a static page with no server behind it, so on its own
it can't discover anything. A banner at the top says so. It's a quick way to try the UI, and,
with the extension installed, a device list you can open from any tab.

### Opening it from the repository's Deployments

Every Pages build is recorded as a deployment of the `github-pages` environment:

1. On the [repository page](https://github.com/melchi45/wisenet-camera-discovery), find
   **Deployments** in the right-hand sidebar (under Releases/Packages) and click
   **github-pages**. This list is shown to signed-in GitHub users.
2. The newest entry at the top is what's live now. It shows the commit it was built from and when.
   Click its URL, <https://melchi45.github.io/wisenet-camera-discovery/>, or **View deployment**.
3. The **Actions** tab → **Pages** workflow shows the same builds with their logs, if a
   deployment is missing or failed.

The URL is always the same, so you can also bookmark it directly. After a push to `main`, the new
build usually goes live within a minute or two. Reload with Ctrl+F5 if the browser still shows the
cached page.

### Testing it

**A. Without the extension (UI only)** — open the URL in any browser. The yellow banner says that
device discovery is not available there; the table stays empty. You can still check the layout,
dark mode, the ⚙️ Settings dialog and the Control panel tabs.

![Web demo banner when no extension or local server is reachable](docs/images/web-demo-static-banner.png)

**B. With the extension (Chrome/Edge)** — the page lists the cameras/NVRs the extension discovers:

1. Install the extension and its native host as in
   [Install the extension from a GitHub Release](#install-the-extension-from-a-github-release-chrome--edge)
   (or from your own build). The extension finds devices on your LAN in the background as soon as
   it's loaded.
2. Open <https://melchi45.github.io/wisenet-camera-discovery/> in the same browser.
3. The banner switches to *"device list and discovery come from the Wisenet extension"*.
   The discovery table and the **DISCOVERY** log fill with every device the extension has found
   so far, and keep updating as new ones answer.
4. **Start Discovery** asks the extension for a new discovery round. **Stop Discovery**
   disconnects from it; the list already shown stays.
5. Try the search box, **View: Star Topology** and the **DISCOVERY** log search on that list.

![GitHub Pages web demo listing the devices the extension discovered](docs/images/web-demo.png)

**C. In a browser without the extension (e.g. Firefox), on a PC that has it** — the native host
can serve the same list on `ws://127.0.0.1:47711/discover`:

1. In Chrome/Edge with the extension, open the installer window → ⚙️ → **Local WebSocket discovery
   server** → check **Enable server** (port `47711` by default). `https://melchi45.github.io` is
   already in its allowed origins.
2. Keep that browser running (the native host lives as long as it does), and open the demo URL in
   the other browser. The banner says *"device list and discovery come from the local WebSocket
   discovery server (ws://127.0.0.1)"*.
3. URL parameters choose the source: `?transport=ws` (local server only),
   `?transport=extension` (extension only), `?wsport=<port>` if you changed the port. For example
   `https://melchi45.github.io/wisenet-camera-discovery/?transport=ws&wsport=47711`.

**D. Connecting to a camera from the demo** — only `https://` cameras can be reached from an https
page. Pick the device, set **Protocol** to HTTPS, and if the connection fails, use **Open camera to
accept certificate** (or ⚙️ → **Camera certificate**) to accept the camera's self-signed
certificate in a new tab, then allow **local network access** when the browser asks, and connect
again.

What does and doesn't work there:

| | On the web demo |
|---|---|
| Device list, search, Table/Star Topology views | ✅ with the extension (B) or its local WebSocket server (C) |
| Start/Stop Discovery | ✅ the same (a round runs in the extension's native host) |
| Live/Playback video, SUNAPI settings | ⚠️ `https://` cameras only, after accepting the camera's certificate and allowing local network access (D). `http://`/`ws://` cameras are blocked as mixed content. Use the extension's own window or `npm run start` for those |
| "Run discovery automatically" toggle | disabled (it's the extension's own setting) |

Notes:

* The page finds the extension by its id, `ihcdpceodailngfjicepeliafblopphg`. The `key` in
  `manifest.json` fixes that id for every unpacked install. A build signed with a different key
  won't be found.
* Only `https://melchi45.github.io` can get the list: the manifest's
  `externally_connectable.matches` and an origin check in the extension's service worker both
  enforce it. The page can only read the device list (IP, MAC, model) and ask for a discovery
  round. It gets no access to the native host or anything else in the extension. See
  [docs/architecture.md](docs/architecture.md#web-pages-the-github-pages-device-list-bridge).
* After updating the extension (`npm run build`), reload it at `edge://extensions` /
  `chrome://extensions` before opening the page.

## Milestones

Releases are git tags (`v*`), built and published by `.github/workflows/release.yml`. Planned
items are in the [Planned (roadmap)](#planned-roadmap) table below, with details in [ROADMAP.md](ROADMAP.md).

### Not released yet: stage 5, camera functions, recorders and AI

Merged, for a later release.

- **Live video of other vendors' cameras** (ROADMAP F52, [PR #223](https://github.com/melchi45/wisenet-camera-discovery/pull/223), extension only): a camera with the **ONVIF** mark in the discovery list has a button for its live video. Sign in with the camera's own account and choose a stream. H.264, H.265 (where the browser can) and JPEG, with sound. A wrong account is never tried again by itself, and is forgotten when the window closes. Checked with an RTSP server, not with a real camera yet. Needs `install-host` run again.

### Not released yet: stage 6, reaching more people

Merged, for the next release.

- **Messages to another program** (ROADMAP F33, [PR #222](https://github.com/melchi45/wisenet-camera-discovery/pull/222), extension only, off by default): ⚙️ **Settings → Messages to another program** sends a JSON message to an address of yours (webhook), for example of Home Assistant, Node-RED or n8n, when a camera is added, disappears or changes, and when an event such as motion begins on a camera chosen under **Event alerts**. Also with the window closed while the browser runs, and without desktop notifications. **Send a test** tells whether it arrives. Run `install-host` again after updating. Camera events were tried with a stand-in only.

### v1.5.25 (2027-01-02)

Stage 8 of the [release stages](ROADMAP.md#release-stages), using recordings. Run `install-host` again after updating. Built with stand-ins for the cameras; not tried with real ones yet.

- **List of recordings** (ROADMAP F46, [PR #216](https://github.com/melchi45/wisenet-camera-discovery/pull/216), extension only): **Tools → Recordings…** finds the recordings of this program by camera and day and plays them, also files of several GB and MPEG-DASH, one after the other. **Check evidence file** tells whether a recording was changed, and **Save this part** cuts a part out into a new MP4 file without changing the picture. Run `install-host` again for it.
- **Search for people and vehicles** (ROADMAP F49, [PR #217](https://github.com/melchi45/wisenet-camera-discovery/pull/217), extension only, off by default): **Tools → Keep for the search** keeps when the video analysis saw a person, a car and so on, and **Search…** lists it by camera, day and time of day and plays the recording at that moment. In this browser only, without pictures, and nobody is told apart. Recordings that were made without the analysis can be analyzed later with **Analyze for the search** ([PR #218](https://github.com/melchi45/wisenet-camera-discovery/pull/218)), at one picture a second.
- **Copies with people hidden** (ROADMAP F50, [PR #219](https://github.com/melchi45/wisenet-camera-discovery/pull/219), extension only): **Hide people…** in the list of recordings saves a part as a copy in which the people that the analysis finds are covered by large blocks. It misses some, so you look through the part first and draw areas over the others. The recording stays as it is; the copy says in each picture that it was changed, and has no sound unless you want it.
- **Time-lapse** (ROADMAP F55, [PR #220](https://github.com/melchi45/wisenet-camera-discovery/pull/220), extension only, off by default): **Tools → Time-lapse…** takes a picture of chosen cameras every 10 seconds to every hour, for days or months, also with this window closed, as long as the browser runs. They are kept as JPEG files and never deleted here. **Make a video…** turns the days that you choose into an MP4 file. Needs saved accounts, and `install-host` run again.
- **Usual times** (ROADMAP F63, [PR #221](https://github.com/melchi45/wisenet-camera-discovery/pull/221), extension only): while the analysis keeps what it saw, it also counts people and vehicles for each hour. **Tools → Usual times…** shows what is usual for a camera, on working days and weekends, and which hours of the last week were different. On request it tells at once, e.g. one person at a time when there is never anybody. Needs at least 4 days of each kind.

### v1.5.24 (2027-01-02)

Stage 7 of the [release stages](ROADMAP.md#release-stages), running a site. Run `install-host` again after updating. Built with stand-ins for the cameras; not tried with real ones yet.

- **New version** (ROADMAP F56, [PR #205](https://github.com/melchi45/wisenet-camera-discovery/pull/205), extension only): a button in the header tells when a newer release is on GitHub, with the download and the steps. It asks github.com once a day while the window is open; ⚙️ **Settings → Updates** switches it off. Nothing is installed by itself.
- **Storage calculator** (ROADMAP F47, [PR #206](https://github.com/melchi45/wisenet-camera-discovery/pull/206), extension only): **Check devices → Storage…** tells how much disk the recordings of the selected cameras need, or how many days fit on a disk, from the bitrate that is set in them. Also for a typed number of cameras, without a login.
- **Compatibility check** (ROADMAP F43, [PR #207](https://github.com/melchi45/wisenet-camera-discovery/pull/207), extension only): **Check devices → Compatibility…** asks one camera for everything that this program reads and tells what works. Nothing is changed. The report can be saved and passed on: it has the model, the firmware and the form of the answers, but no address, serial number, name, account or picture.
- **Standard settings** (ROADMAP F44, [PR #208](https://github.com/melchi45/wisenet-camera-discovery/pull/208), extension only): **Check devices → Standard…** keeps one standard for all cameras (NTP servers; codec, resolution, frame rate and bitrate by profile name), shows which cameras differ, and sets only what differs after you confirmed it. The standard can be taken from a camera. Not tried with real devices yet.
- **Picture problems** (ROADMAP F45, [PR #209](https://github.com/melchi45/wisenet-camera-discovery/pull/209), extension only, off by default): **Device status → Check the pictures** finds cameras whose picture is black, covered, blurred, frozen or turned to another place. Accept a good picture of each camera once; only its coarse outline is kept in this browser. Not tried with real cameras by day and night yet.
- **Answers in a sentence** (ROADMAP F65, [PR #210](https://github.com/melchi45/wisenet-camera-discovery/pull/210), extension only): **Ask about the cameras** also calculates ("What is 17 times 23?") and tells in a sentence what it can do, in Korean or English, when it is asked for something else. Needs `nn_mcp` 0.1.1 or later with its `tools.ckpt`, from [NN_Analysis](https://github.com/melchi45/nn_analysis/releases); with 0.1.0 nothing changes.
- **Outage history** (ROADMAP F48, [PR #211](https://github.com/melchi45/wisenet-camera-discovery/pull/211), extension only, off by default): **Outages → Keep the history** keeps when each camera stopped and began to answer, also with the window closed while the browser runs, and saves a report or CSV of the last day, week, month or longer. Time in which nothing was watched is shown as such, not as an outage. Run `install-host` again for it.
- **Floor plan** (ROADMAP F51, [PR #212](https://github.com/melchi45/wisenet-camera-discovery/pull/212)): add a picture of the building and click each camera onto its place. In the extension each one shows its state as in **Device status**, in color and with a sign; a click plays it. Several plans, kept in this browser, with export and import.
- **Installation checklist** (ROADMAP F53, [PR #213](https://github.com/melchi45/wisenet-camera-discovery/pull/213)): **Checklist** keeps for each camera whether view, focus, recording, time and network were checked, by whom and when, with a note, and puts it into the installation report. What **Check devices** read is filled in.
- **Pixel density** (ROADMAP F54, [PR #215](https://github.com/melchi45/wisenet-camera-discovery/pull/215)): in **Tools**, mark something of a known length in the video and see how many pixels a meter has there, and whether that is enough to describe a person, read a number plate or identify somebody, by the levels of IEC 62676-4:2025.

### v1.5.23 (2027-01-01)

Stages 9 and 10 of the [release stages](ROADMAP.md#release-stages), better video analysis and asking an AI about the cameras, and what is finished of stage 4, setting up devices. Run `install-host` again after updating.
What changes settings of devices does so only after a confirmation. Not tried with real devices yet.

- **Ask about the cameras** (ROADMAP F65, [PR #204](https://github.com/melchi45/wisenet-camera-discovery/pull/204), extension only): a panel at the right takes requests in plain words, in Korean or English: "which cameras show people", "tell me if somebody stays for more than 5 minutes", "is the person of camera A on another camera". The program `nn_mcp` of
  [NN_Analysis](https://github.com/melchi45/nn_analysis/releases) answers on this PC, connected over the Model Context Protocol. Results show in the panel, as boxes in the video, in the event history and as popups. Put the files of its package into
  `%LOCALAPPDATA%\WisenetIPInstaller\nn-analysis` (Linux: `~/.local/share/WisenetIPInstaller/nn-analysis`). [Details](docs/ai-requests/SRS.md).
- **Or ask another AI** (ROADMAP F66, [PR #204](https://github.com/melchi45/wisenet-camera-discovery/pull/204), extension only): Claude, Gemini, ChatGPT, Muse or a service in the format of OpenAI, with your own API key. Pictures of the cameras then leave the PC, so you have to allow it for each service. The key is not stored. Tested with a stand-in only.

- **Set time** (ROADMAP F14, [PR #190](https://github.com/melchi45/wisenet-camera-discovery/pull/190), extension only): **Check devices**, select devices that accepted the login, **Set time…**. Sets NTP servers, or once the time of this PC, which switches NTP off.
  You see the present and the new setting of each device first, and nothing is sent before you confirm it. The devices are changed one after the other and asked afterwards whether it worked.
- **Video settings** (ROADMAP F23, [PR #191](https://github.com/melchi45/wisenet-camera-discovery/pull/191), extension only): **Check devices → Video settings…** changes codec, resolution, frame rate or bitrate of a video profile on several cameras at once,
  with the same confirmation. You choose the profile by its name; the table tells afterwards what each camera really has. Recorders are left out.
- **Back up and restore** (ROADMAP F18, [PR #192](https://github.com/melchi45/wisenet-camera-discovery/pull/192), extension only): **Check devices → Back up…** saves the NTP servers and video profiles of the selected devices to a file, compares them with such a file later, and
  sets back what differs, with the same confirmation. Network, users and passwords are not in it. A replaced device with the same address and model is found too.
- **Video analysis finds more** (ROADMAP F57, F58, F59, [PR #196](https://github.com/melchi45/wisenet-camera-discovery/pull/196), extension only): each picture is also looked at in 2×2 or 3×2 parts, as many as the PC can do, so that people and vehicles that are far away or close together are found: 42 instead of 10
  people in a test picture. ⚙️ **Settings → Video analysis** chooses the **model** (Fast, Balanced, Accurate; the larger ones are downloaded on a click or taken from a file) and the **graphics card** (NVIDIA, AMD, Intel through WebGPU, without CUDA).
  Not measured on a real graphics card yet.
  Parts where nothing moves are not computed again, and people who are half hidden for a while are not lost ([PR #198](https://github.com/melchi45/wisenet-camera-discovery/pull/198)).
- **AI apps follow the video analysis** (ROADMAP F61, [PR #197](https://github.com/melchi45/wisenet-camera-discovery/pull/197), extension only, off by default): with ⚙️ → **Let AI apps read the results of the video analysis** on, the MCP tool `get_analysis` gives counts, boxes and met rules of each camera while it is
  analyzed, and can wait for the next event. No pictures. [Details](docs/mcp-server.md#what-the-video-analysis-sees).
- **Who looks alike on another camera** (ROADMAP F60, [PR #199](https://github.com/melchi45/wisenet-camera-discovery/pull/199), extension only, off by default): with ⚙️ **Settings → Video analysis → Suggest the same person on other cameras** on, **People seen…** lists the people of the last hour; choose one to see who is alike on the other cameras, with a percentage.
  It compares clothes and shape, not faces, and only suggests. Everything stays in the memory of the window for an hour at most. Needs a model of 29 MB, downloaded on a click. Not tried with two real cameras yet. [Details](docs/video-analysis/SRS.md).
- **Fix:** in the multi-camera view, people on a camera without zones were not followed from picture to picture, so those who were half hidden came and went ([PR #199](https://github.com/melchi45/wisenet-camera-discovery/pull/199)).
- **Fix:** a recording folder typed right after opening **Tools** could be added to the folder that the program offers, and the recording went there ([PR #191](https://github.com/melchi45/wisenet-camera-discovery/pull/191)).

### v1.5.22 (2027-01-01)

Stage 3 of the [release stages](ROADMAP.md#release-stages), seeing the state of a site. Nothing here changes a device. Not tried with real devices yet.

- **Device status** (ROADMAP F13, [PR #186](https://github.com/melchi45/wisenet-camera-discovery/pull/186), extension only): a dialog that reads storage, recording setup and clock of all listed devices with a saved account every few minutes and shows the ones with a problem first, with the time since when.
- **Bandwidth per stream** (ROADMAP F25, [PR #187](https://github.com/melchi45/wisenet-camera-discovery/pull/187)): behind the name of each camera in the multi-camera view and of each channel in the channel grid, and for all together. It counts what really arrives, with sound and metadata. With `@melchi45/rtsp-over-websocket` 1.1.27.
- **Channels of a recorder** (ROADMAP F16, [PR #188](https://github.com/melchi45/wisenet-camera-discovery/pull/188)): the row of an NVR opens to its channels, and a click plays one Live. **Play** now also works with Device Type NVR. Not tested with a real recorder yet.
- **Fix:** a channel typed before **Connect** was shown as channel 1 afterwards, while the typed one played ([PR #188](https://github.com/melchi45/wisenet-camera-discovery/pull/188)).

### v1.5.21 (2026-12-31)

Stage 2 of the [release stages](ROADMAP.md#release-stages), watching several cameras. Run `install-host` again after updating.

- **Event alerts with the window closed** (ROADMAP F12, [PR #182](https://github.com/melchi45/wisenet-camera-discovery/pull/182), extension only): **Settings**, **Event alerts** shows motion, alarm inputs and other events of up to 16 chosen cameras as desktop notifications. It needs their saved accounts and is off at first.
  Not tested with a real camera yet. [Details](docs/event-alerts/SRS.md).
- **Fix: recorded files that do not play** (ROADMAP M13, [#183](https://github.com/melchi45/wisenet-camera-discovery/issues/183), [PR #185](https://github.com/melchi45/wisenet-camera-discovery/pull/185)): when the video had played for a while before **Record**, the picture began many seconds late in the file. With `@melchi45/rtsp-over-websocket` 1.1.26, which also keeps
  sound and picture together in a long session. Files recorded before stay as they are; the pictures in them are complete.
- **More layouts for the channels of one camera** (ROADMAP F42, [PR #178](https://github.com/melchi45/wisenet-camera-discovery/pull/178)): 1×2, 2×1, and one large channel with three or five small ones beside it. The selected channel is the large one.
- **Video analysis in the 2×2 / 3×3 view** (ROADMAP F40, [PR #180](https://github.com/melchi45/wisenet-camera-discovery/pull/180), extension only): **Analyze video** finds people and vehicles in every camera that shows, with the zones of the **Tools** tab, and can start a camera's recording.
  The cameras take turns, about 5 pictures a second for all of them. [Details](docs/video-analysis/SRS.md).

### v1.5.20 (2026-12-31)

Stage 1 of the [release stages](ROADMAP.md#release-stages), recording complete. Run `install-host` again after updating.

- **Save a range of Playback** (ROADMAP F7, [PR #177](https://github.com/melchi45/wisenet-camera-discovery/pull/177), extension only): choose a start and an end time in the timeline, then **Save playback range** in the **Tools** tab plays it once at normal speed and saves it as one MP4 file or
  MPEG-DASH folder. Not tested with a real camera yet.
- **Evidence files for recordings** (ROADMAP F31, [PR #176](https://github.com/melchi45/wisenet-camera-discovery/pull/176), extension only): with **Evidence file** in the **Tools** tab each recording gets a small file with its checksum, camera and times, signed with a key of this PC.
  **Check a recording…** tells whether the video was changed since. [Details](docs/recording/SRS.md).

### v1.5.19 (2026-12-31)

Run `install-host` again after updating.

- **Record only on events** (ROADMAP F41, [PR #175](https://github.com/melchi45/wisenet-camera-discovery/pull/175), extension only): motion and other ONVIF events of the camera, and met rules of the video analysis, start a recording, with the 5 seconds before. In the **Tools** tab, also for the
  2×2 / 3×3 view with each camera's own ONVIF events. Not tested with the events of a real camera yet.
- **Record only at set times, and delete old recordings** (ROADMAP F41, [PR #173](https://github.com/melchi45/wisenet-camera-discovery/pull/173), extension only), in the **Tools** tab, also for the 2×2 / 3×3 view. Record has to be pressed and the window stays open. Deleting is off at first; it goes by days
  or by size, for good, and only takes recordings that this program made in that folder from this version on. [Details](docs/recording/SRS.md).
- **Fixed: connecting to an intercom opened "SIP test call failed."** ([issue #170](https://github.com/melchi45/wisenet-camera-discovery/issues/170), [PR #172](https://github.com/melchi45/wisenet-camera-discovery/pull/172)) although nobody made a test call: it was the result of an old one.
- **Fixed: a recording said that it runs while nothing was saved** ([issue #169](https://github.com/melchi45/wisenet-camera-discovery/issues/169), [PR #172](https://github.com/melchi45/wisenet-camera-discovery/pull/172)). It now says "Waiting for a key frame…" until the file begins. With MJPEG that took up to
  a minute; the file now begins at once, with `@melchi45/rtsp-over-websocket` 1.1.25.

### v1.5.18 (2026-12-31)

- **Record several cameras at once** (ROADMAP F41, [PR #168](https://github.com/melchi45/wisenet-camera-discovery/pull/168), extension only): **Record** in the 2×2 / 3×3 view saves every camera that it shows to files of its own, with the folder and the settings of the
  **Tools** tab. **Large picture** records the camera's largest picture and not the small one on the screen. A camera that is down is tried again every 30 s. Closing the view ends it. Not tested with real cameras yet.

### v1.5.17 (2026-12-31)

Run `install-host` again after updating.

- **Recording to MP4** (ROADMAP F41, [PR #163](https://github.com/melchi45/wisenet-camera-discovery/pull/163), extension only): Control panel → **Tools** → **Record** saves the live video that plays to a folder, as the camera sends it, in files of
  10 minutes. A file plays up to the last second after a power cut. Sound is off at first; old files are not deleted. With `@melchi45/rtsp-over-websocket` 1.1.24, which hands out the video for it. [Details](docs/recording/SRS.md).
- **Recording as MPEG-DASH** (ROADMAP F41, [PR #166](https://github.com/melchi45/wisenet-camera-discovery/pull/166)): the same button, with **Format** set to MPEG-DASH. Each recording is a folder with `manifest.mpd`, for playing from a web server with a player such as
  dash.js. To watch on the PC, keep MP4.
- **1×1, 2×2 and 3×3 for the channels of one camera** (ROADMAP F42, [PR #167](https://github.com/melchi45/wisenet-camera-discovery/pull/167)): while **Several channels** plays, buttons below the video choose how many channels show at once. What stays on the page plays on.

### v1.5.16 (2026-12-31)

Run `install-host` again after updating.

- **Zones and lines in the video analysis** (ROADMAP F40, [PR #162](https://github.com/melchi45/wisenet-camera-discovery/pull/162), extension only): draw them on the video in Control panel → **Tools**. The event history and a popup tell when
  someone enters a zone, stays too long, when there are too many, or when a line is crossed. [Details](docs/video-analysis/SRS.md).

### v1.5.15 (2026-12-31)

Run `install-host` again after updating.

- **Video analysis, first part** (ROADMAP F40, [PR #161](https://github.com/melchi45/wisenet-camera-discovery/pull/161), extension only): Control panel → **Tools** → **Analyze video** finds people, vehicles, animals and bags in the video that plays,
  and shows boxes and counts. It runs on the PC's processor; no picture is saved or sent. The zip grew from 3 to 10 MB. [Details](docs/video-analysis/SRS.md).
- **Cameras of other vendors in the discovery list** (ROADMAP F8, [PR #159](https://github.com/melchi45/wisenet-camera-discovery/pull/159), extension only): cameras found over ONVIF are now in the same list as the Wisenet cameras, with an
  **ONVIF** badge and a button for their web page. Nothing signs in to them. The ONVIF search stays off by default.

### v1.5.14 (2026-12-31)

Run `install-host` again after updating.

- **Search IP range** (ROADMAP F8, [PR #157](https://github.com/melchi45/wisenet-camera-discovery/pull/157), extension only): finds possible cameras in networks that the automatic search does not reach, up to 65536 private addresses.
  It signs in to nothing; you choose which of the devices found go into the list. 1000 addresses take about a minute, all 65536 about 50 minutes.

### v1.5.13 (2026-12-31)

Run `install-host` again after updating.

- **Security: `three@0.84.0` is gone** (ROADMAP S1, [PR #155](https://github.com/melchi45/wisenet-camera-discovery/pull/155), [rtsp-over-websocket PR #12](https://github.com/melchi45/rtsp-over-websocket/pull/12)): the player had this library with a high-severity advisory
  (GHSA-fq6p-x6j3-cmmq) built in, without using it. `@melchi45/rtsp-over-websocket` 1.1.23 is without it, and its main file is 24% smaller. Dewarp is not affected.

### v1.5.12 (2026-12-31)

Run `install-host` again after updating.

- **Search for cameras of other vendors** (ROADMAP F8, [PR #153](https://github.com/melchi45/wisenet-camera-discovery/pull/153), extension only): with ⚙️ → **Also search for cameras of other vendors (ONVIF)** on, they are listed below the discovery result with name, model and
  a link to their web page. Off by default. Signing in, video and Check devices stay for Wisenet cameras.

### v1.5.11 (2026-12-30)

Run `install-host` again after updating.

- **Choose the cameras of the multi-camera view** (ROADMAP F5, [PR #151](https://github.com/melchi45/wisenet-camera-discovery/pull/151)): **Choose cameras** in the 2×2 / 3×3 view shows only the cameras that you tick, and remembers them for the next time.
  Before, it was always the discovery list from the top. Cameras that are already playing go on without another login.

### v1.5.10 (2026-12-30)

Run `install-host` again after updating.

- **Fix: Live video that stutters on some connections** ([PR #149](https://github.com/melchi45/wisenet-camera-discovery/pull/149), [rtsp-over-websocket PR #11](https://github.com/melchi45/rtsp-over-websocket/pull/11)): with some H.264 streams that have few
  frames per second, the browser held frames back until it was too late to show them. A PNM-C32083RVQ lost up to a third of its frames this way, different on
  every connection. Comes with `@melchi45/rtsp-over-websocket` 1.1.22.
- **Fix: cameras reported as gone too early** ([#146](https://github.com/melchi45/wisenet-camera-discovery/issues/146), [PR #147](https://github.com/melchi45/wisenet-camera-discovery/pull/147)): when an AI app asked often what has changed, a camera that did not answer
  for a moment was "gone" after about 45 seconds instead of about 3 minutes, and then added again. A device that misses most searches can still be reported this way.

### v1.5.9 (2026-12-30)

Run `install-host` again after updating.

- **Fix: cameras that do not exist** ([#143](https://github.com/melchi45/wisenet-camera-discovery/issues/143), [PR #144](https://github.com/melchi45/wisenet-camera-discovery/pull/144)): some packets on the discovery port have another layout and were read as cameras with
  an unreadable name and the IP address `4A`. AI apps and the desktop notifications told about each one as added, and later as gone. An answer without valid
  addresses is now dropped, also in the discovery list, the local server and the npm package.

### v1.5.8 (2026-12-30)

Run `install-host` again after updating.

- **Fix: an AI app could wait minutes for changed cameras** (ROADMAP M10, [#137](https://github.com/melchi45/wisenet-camera-discovery/issues/137), [PR #140](https://github.com/melchi45/wisenet-camera-discovery/pull/140)): when `list_changes` and the
  desktop notifications began at the same moment, their searches kept meeting, and the AI app's was refused each time. A refused search is now
  repeated after seconds, also for `find_problems`.
- **Fix: Connect in Playback without a picked time** (ROADMAP M11, [#138](https://github.com/melchi45/wisenet-camera-discovery/issues/138), [PR #140](https://github.com/melchi45/wisenet-camera-discovery/pull/140)): it showed "start time is empty" and Play stayed
  disabled. Now it only connects, and the time that you pick plays.

### v1.5.7 (2026-12-30)

Run `install-host` again after updating.

- **Less memory with several cameras** (ROADMAP M9, [PR #133](https://github.com/melchi45/wisenet-camera-discovery/pull/133), extension only): all cameras of a window share two native host processes, one for logins and one for
  video, instead of two each. Nine cameras started up to 18, about 1.1 GB. When the video's process ends, the cameras that were playing connect again by themselves.
  Works with the native host that is already registered. After running `install-host` again, one oversized answer of a camera can not end the others' connections either.
- **AI apps see snapshots that you share** (ROADMAP F37, [PR #134](https://github.com/melchi45/wisenet-camera-discovery/pull/134)): off by default. With ⚙️ → **Let AI apps see snapshots** on and **For AI apps** ticked in **Check devices**, the MCP
  server's new tool `get_snapshot` gives AI apps those pictures for 24 hours. They go to the provider of the AI app.

### v1.5.6 (2026-12-30)

Run `install-host` again after updating.

- **AI apps read the results of Check devices** (ROADMAP F37, [PR #130](https://github.com/melchi45/wisenet-camera-discovery/pull/130)): with ⚙️ → **Check results for AI apps** on, the MCP server's new tool `list_device_checks`
  gives model, firmware, serial number, storage, recording setup and clock of the devices that you checked. Off by default; no accounts and no pictures.
  Run `install-host` again after updating.
- **Desktop notification about changed cameras** (ROADMAP F39, [PR #129](https://github.com/melchi45/wisenet-camera-discovery/pull/129), extension only): ⚙️ → **Notifications**. While the browser runs, also without the window, it tells
  which cameras are new, do not answer any more, or have another address or other settings. Off by default. Run `install-host` again after updating.
- **Changes from while nothing was watching** (ROADMAP F39, [PR #128](https://github.com/melchi45/wisenet-camera-discovery/pull/128)): AI apps also learn which cameras were added, disappeared or changed since the MCP server
  ran the last time. The last list is kept in a file of the user, without passwords.
- **Fix: playback times off by the camera's time zone** ([PR #132](https://github.com/melchi45/wisenet-camera-discovery/pull/132)): with the browser in another time zone than the camera, a day clicked right after Connect could set a Selected Time
  that was hours off. Recording searches now wait until the camera's time zone is known. Also in v1.5.5 and older.

### v1.5.5 (2026-12-30)

Run `install-host` again after updating.

- **Fix: the page could freeze** ([PR #126](https://github.com/melchi45/wisenet-camera-discovery/pull/126)): while the 2×2 or 3×3 view, the channel grid or Connect signed in, each camera stopped the whole page until it answered,
  and a reload at that moment could hang the tab. Also in v1.5.4 and older.
- **AI apps test the connection to a camera** (ROADMAP F37, [PR #125](https://github.com/melchi45/wisenet-camera-discovery/pull/125)): the MCP server's new tool `test_connection` tells whether a discovered camera's HTTP, HTTPS
  and RTSP ports answer, and how fast.
- **Command for Claude Code** (ROADMAP F37, [PR #125](https://github.com/melchi45/wisenet-camera-discovery/pull/125)): ⚙️ → **Local WebSocket discovery server** copies the ready `claude mcp add` command, the same text for
  PowerShell, `cmd` and bash.
- **Warning before an account is saved without HTTPS** (ROADMAP F11, [PR #124](https://github.com/melchi45/wisenet-camera-discovery/pull/124)): with **Remember the account** on, the connection card and Check devices
  say when the login is not encrypted. The account is still saved.

### v1.5.4 (2026-12-29)

Run `install-host` again after updating.

- **The channels of one camera in the video panel** (ROADMAP F38, [PR #109](https://github.com/melchi45/wisenet-camera-discovery/pull/109)): **Several channels** beside Channel now shows them there, four on a page,
  instead of in a dialog. Click a channel to use the controls on it; double-click to enlarge it, Esc to go back. Play, Stop, Pause and
  Resume work on the selected channel or on all shown. Connect opens the channels again when they were open the last time. Live only.
- **Snapshots in the installation report** (ROADMAP F15, [PR #110](https://github.com/melchi45/wisenet-camera-discovery/pull/110)): tick **Snapshot** in **Check devices**, and **Report** shows a small picture of every
  device that was checked. Needs the native host of this version.
- **Saved device accounts** (ROADMAP F11, [PR #111](https://github.com/melchi45/wisenet-camera-discovery/pull/111), extension only): **Check devices** → **Remember the account** saves the account of
  every device where the login worked, encrypted, with the key in a file on this computer. Check devices with an empty password, Connect,
  the camera tour and the 2×2 view then use each camera's own account. A refused one is not tried again.
- **AI apps find problems in the camera list** (ROADMAP F37, [PR #116](https://github.com/melchi45/wisenet-camera-discovery/pull/116)): the MCP server's new tool `find_problems` tells IP conflicts, addresses in another
  subnet, devices still on the default IP, and devices without a password.
- **AI apps learn about changed cameras** (ROADMAP F39, [PR #113](https://github.com/melchi45/wisenet-camera-discovery/pull/113)): the MCP server has a new tool `list_changes`: added, gone, another IP address, or another name,
  port, protocol, subnet mask, gateway or password state. AI apps with MCP events can subscribe and are told by themselves. The Node.js server's
  webhook also reports changed settings (`device.changed`).
- **Nine cameras at once** (ROADMAP F5, [PR #115](https://github.com/melchi45/wisenet-camera-discovery/pull/115)): the 2×2 view can switch to **3×3**, and its window is now as large as the screen height allows.
- **MCP settings to copy, without a token** (ROADMAP F37, [PR #105](https://github.com/melchi45/wisenet-camera-discovery/pull/105), [PR #117](https://github.com/melchi45/wisenet-camera-discovery/pull/117), [PR #119](https://github.com/melchi45/wisenet-camera-discovery/pull/119)): ⚙️ → **Local WebSocket discovery server** copies ready settings for an AI
  app, with the program path. The MCP server finds the extension's local server by itself, also after **Regenerate** or with another port. Existing
  registrations with a token keep working. When you update to a new folder, copy the settings again.
- **MCP address for AI apps** (ROADMAP F37, MCP-1, [PR #118](https://github.com/melchi45/wisenet-camera-discovery/pull/118)): AI apps can also connect to `http://127.0.0.1:47711/mcp`, served by the extension while the
  browser runs, instead of starting a program. ⚙️ → **Local WebSocket discovery server** copies the settings, with the token. Off until that
  server is turned on. See [docs/mcp-server.md](docs/mcp-server.md#use-the-address-http).
- **Remember the account when connecting** (ROADMAP F11, [PR #120](https://github.com/melchi45/wisenet-camera-discovery/pull/120)): **Remember the account** is also in the connection card, and stays on until you turn
  it off. After a successful login the account is saved, encrypted, for that camera.
- **Check saved accounts at the start** (ROADMAP F11, [PR #121](https://github.com/melchi45/wisenet-camera-discovery/pull/121)): with ⚙️ → **Saved accounts** turned on, the first window after a browser start signs in once
  to every listed device with a saved account, and tells which logins no longer work. **Enter new password** opens Check devices for those.
- **Sort the Check devices table** (ROADMAP F4, [PR #122](https://github.com/melchi45/wisenet-camera-discovery/pull/122)): click a heading, for example Result, and again for the other direction.
- **Fixed: HTTP cameras failed with "Camera not reachable" or "Could not connect"** ([PR #107](https://github.com/melchi45/wisenet-camera-discovery/pull/107)) in the extension, on Connect and in the 2×2 view:
  the browser's own login window held the request. The native host logs in to them now.
- **Fixed: a device without video looked like a black playing tile** ([PR #107](https://github.com/melchi45/wisenet-camera-discovery/pull/107)) in the 2×2 view. It now says "No video received".

### v1.5.3 (2026-12-29)

- **Multi-camera view, 2×2** (ROADMAP F5, [PR #96](https://github.com/melchi45/wisenet-camera-discovery/pull/96), [PR #97](https://github.com/melchi45/wisenet-camera-discovery/pull/97)): **2×2 view** in the discovery list shows the live video of four
  listed cameras at once, page by page, each with a low-resolution stream.
- **Webhook for discovery changes** (ROADMAP F33, [PR #98](https://github.com/melchi45/wisenet-camera-discovery/pull/98)): with `WEBHOOK_URL` set, the Node.js example server sends a JSON message when a
  device appears, disappears or gets another address, for home automation. See
  [src/nodejs/README.md](src/nodejs/README.md#webhook-devices-added-and-gone). Not yet tested by
  switching a real camera off and on.
- **MCP server for AI apps** (ROADMAP F37, [PR #101](https://github.com/melchi45/wisenet-camera-discovery/pull/101)): started with `--mcp`, the native host lets an AI app list the
  discovered cameras, look one up by IP or MAC, and search again. Read-only. Setup:
  [docs/mcp-server.md](docs/mcp-server.md).
- **Several channels of one camera at once** (ROADMAP F36, [PR #103](https://github.com/melchi45/wisenet-camera-discovery/pull/103)): when the connected camera has more than one channel, **Several channels**
  beside Channel opens them together; check the ones to see.

### v1.5.2 (2026-12-29)

- **Camera tour** (ROADMAP F29, [PR #94](https://github.com/melchi45/wisenet-camera-discovery/pull/94)): **Start tour** in the discovery list shows the live video of the listed cameras
  one after another, 5 to 60 seconds each. A camera that refuses the login is left out, so its account isn't locked.
- **Extension description and toolbar menu in 20 languages** (ROADMAP F9, [PR #93](https://github.com/melchi45/wisenet-camera-discovery/pull/93)), in the browser's language.

### v1.5.1 (2026-12-29)

- **Network test** (ROADMAP F25, [PR #91](https://github.com/melchi45/wisenet-camera-discovery/pull/91)): **Check devices → Test network** shows, without a login, whether the HTTP,
  HTTPS and RTSP ports of the selected devices answer, and how fast. After updating, run `install-host` again.
- **Security checks** (ROADMAP F26, [PR #90](https://github.com/melchi45/wisenet-camera-discovery/pull/90)): the discovery list marks devices that say no password is set. The
  installation report also lists unencrypted web access and firmware older than the same model in the list.

### v1.5.0 (2026-12-28)

- **Check devices** (ROADMAP F4, [PR #88](https://github.com/melchi45/wisenet-camera-discovery/pull/88)): in the extension, read the model, firmware, serial number, storage,
  recording setup and clock difference of several devices at once with one account, and save them as CSV. The
  installation report fills in the devices checked this way.

### v1.4.2 (2026-12-28)

- **Fixed: Live video stood still on some cameras with audio** ([rtsp-over-websocket PR #10](https://github.com/melchi45/rtsp-over-websocket/pull/10)): when a
  camera's audio clock is far from its video clock, the picture stopped after a few frames although data kept
  arriving, and Pause, Resume and Play seemed to do nothing. Comes with `@melchi45/rtsp-over-websocket` 1.1.21.

### v1.4.1 (2026-12-28)

- **Installation report** (ROADMAP F15, [PR #83](https://github.com/melchi45/wisenet-camera-discovery/pull/83)): **Report** next to Export CSV saves the listed devices as a printable
  page (or PDF) with site, note, problems found, and the model and firmware of the cameras you connected to.
- **Register the native host with a double-click** (ROADMAP D1, [PR #82](https://github.com/melchi45/wisenet-camera-discovery/pull/82)): `install-host.cmd` and
  `uninstall-host.cmd` on Windows. The install scripts no longer need the extension ID.
- **Fixed: Play right after a channel change** ([PR #84](https://github.com/melchi45/wisenet-camera-discovery/pull/84)): the new channel did not keep playing and Stop did nothing.
  Play now waits until the camera connection is ready.

### v1.4.0 (2026-12-28)

**New in the window**

- **UI languages, phase 1** (ROADMAP F9, PR #58): ⚙️ Settings → **Language** (Auto = the browser's language, or
  one of 20: English, 한국어, 日本語, 简体中文, 繁體中文, Español, Português (Brasil), Français, Deutsch,
  Italiano, Nederlands, Polski, Čeština, Русский, Українська, Türkçe, Tiếng Việt, ไทย,
  Bahasa Indonesia, हिन्दी). Translates the header, toolbar, connection card and status line, device
  summary, Control tab names and the Settings dialog, at once and without reopening the window. See
  [docs/i18n-component/](docs/i18n-component/).
- **Export the discovery list** (ROADMAP F2, PR #59): **Export CSV** next to the list's View selector saves the
  rows the list shows (search filter and sort applied) as a CSV file that Excel opens.
- **Discovery list checks** (ROADMAP F3, PR #62, #66): badges for new devices, IP conflicts, the factory default IP and
  devices outside the PC's subnets, and a line naming the devices that answered last time but not now.
- **Saved devices** (ROADMAP F19, PR #66): save devices with a site and a note, add ones discovery can't reach,
  filter and group by site, and move the list between PCs as a file.
- **Playback bookmarks** (ROADMAP F30, PR #66): mark positions in a recording with a note, go back to them, export.
- **Event history** (ROADMAP F28, PR #62): **Event history** in the ONVIF Information panel lists the events of the
  playing cameras while the page is open, with search and CSV export.
- **Keyboard shortcuts** (ROADMAP F20, PR #62): Space (play/pause), ← / → (frame step in Playback), F (fullscreen).
- **UI languages, phase 2** (ROADMAP F9, PR #65, #67, #71): the discovery list, all Control tabs, player buttons, the
  calendar, the playback timeline, the event history, log panel controls and messages are translated too.

**Fixes**

- **Fixed: discovery found nothing when the extension was installed from the release zip** ([PR #78](https://github.com/melchi45/wisenet-camera-discovery/pull/78)): the native
  host needs the `ws` package, which was not in the zip, so it exited at once. Releases up to v1.3.5 have
  this problem; builds from source did not. Workaround for them: run `npm install ws` in the extracted `native-host` folder.
- **Message dialogs show text from the camera as plain text** (PR #71), not as HTML.
- **Fixed: HTTPS cameras on a port other than 443** (extension, PR #70): the connection no longer falls back to HTTP.
- **Fixed: the npm package shipped the old web page** ([PR #72](https://github.com/melchi45/wisenet-camera-discovery/pull/72)): the release workflow ran the unit tests after the
  build, and they rebuild `dist/nodejs/` with the legacy page.

**Install, npm package and guides**

- **Windows zip without Node.js** (ROADMAP D1, [PR #79](https://github.com/melchi45/wisenet-camera-discovery/pull/79)): releases get a second zip whose native host is one
  executable with Node.js inside. The install scripts use it when it is there. Not code-signed yet.
- **Fisheye dewarp guide** (PR #56): [docs/fisheye-dewarp.md](docs/fisheye-dewarp.md) with a capture of every
  Dewarp layout from a real fisheye camera.
- **Native host uninstall script** (ROADMAP D5, PR #57): `uninstall-host.ps1`/`uninstall-host.sh` remove the
  registration for both Chrome and Edge; see [Uninstalling](#uninstalling).
- **Fewer extension permissions** (ROADMAP S2, PR #57): the unused `clipboardRead` and `notifications` are gone.
  `host_permissions` stays `<all_urls>`, because cameras are at arbitrary addresses.
- **Command-line tool** (ROADMAP F34, PR #59): `wisenet-discover`, in the npm package, prints one discovery
  round as a table, `--json` or `--csv`. See [below](#using-the-published-npm-package-github-packages).
- **npm package API** (ROADMAP D4, PR #59): TypeScript types, and `require()` of the package root gives the API
  instead of starting a discovery run. `node index.js` still runs the demo. There is no `exports` map:
  it would break imports of other files in the package.

**Development**

- **Supported Node.js versions** (ROADMAP D6, PR #57): `engines` is `>=22` in both `package.json` files, and CI
  builds and runs the unit tests on Node.js 22 and 24.
- **Automated dependency updates** (ROADMAP M7, PR #59): Dependabot, weekly for the root package. It needs
  `GH_PACKAGES_TOKEN` as a *Dependabot* secret too (`.github/dependabot.yml`).
- **Windows CI** (ROADMAP M6, PR #63): every push also builds and runs the unit tests on Windows, and installs,
  starts and uninstalls the native host there and on Linux.
- **Stricter type checking** (ROADMAP M5, PR #62, #68): everything compiles with `strict`.
- **Extension tests** (ROADMAP M2, PR #70): the built extension runs in Chromium with its native host on every push.
- **Dated libraries** (ROADMAP M4, PR #64): Star Topology uses the maintained `vis-network` instead of `vis`, and
  Playback no longer needs `moment`.
- **Project memory split** (ROADMAP M3, PR #69): `MEMORY.md` is an index of `docs/memory/<area>.md`.
- **The old page is gone** (ROADMAP M1, M4, [PR #75](https://github.com/melchi45/wisenet-camera-discovery/pull/75)): `src/shared/` and the `vis`, `moment` and `moment-timezone`
  packages are removed, and `npm run build` builds the web page once. The page people see is the same.
- **Linter** (ROADMAP M5, [PR #76](https://github.com/melchi45/wisenet-camera-discovery/pull/76)): `npm run lint` (ESLint, bug-finding rules only) runs in CI. No change to the page.
- **Shorter `CLAUDE.md`** (ROADMAP M3, [PR #77](https://github.com/melchi45/wisenet-camera-discovery/pull/77)): the explanations moved to `docs/page-notes.md` and `docs/environment-gotchas.md`.

### Released

| Version | Date | Highlights |
|---|---|---|
| v1.5.20 | 2026-12-31 | **Save a range of Playback** ([PR #177](https://github.com/melchi45/wisenet-camera-discovery/pull/177)); **evidence files** that show whether a recording was changed ([PR #176](https://github.com/melchi45/wisenet-camera-discovery/pull/176)). Details above |
| v1.5.19 | 2026-12-31 | **Record only at set times; delete old recordings** ([PR #173](https://github.com/melchi45/wisenet-camera-discovery/pull/173)). **Record only on events** ([PR #175](https://github.com/melchi45/wisenet-camera-discovery/pull/175)). Fixes: the popup of an old SIP test call; a recording that has not begun says so ([PR #172](https://github.com/melchi45/wisenet-camera-discovery/pull/172)). Details above |
| v1.5.18 | 2026-12-31 | **Record several cameras at once** from the 2×2 / 3×3 view ([PR #168](https://github.com/melchi45/wisenet-camera-discovery/pull/168)). Details above |
| v1.5.17 | 2026-12-31 | **Recording to MP4** of the live video ([PR #163](https://github.com/melchi45/wisenet-camera-discovery/pull/163)), or MPEG-DASH ([PR #166](https://github.com/melchi45/wisenet-camera-discovery/pull/166)); 1×1, 2×2 and 3×3 for the channels of one camera ([PR #167](https://github.com/melchi45/wisenet-camera-discovery/pull/167)). Details above |
| v1.5.16 | 2026-12-31 | **Zones and lines in the video analysis**: enters, stays, too many, crosses ([PR #162](https://github.com/melchi45/wisenet-camera-discovery/pull/162)). Details above |
| v1.5.15 | 2026-12-31 | **Video analysis**: boxes and counts of people and vehicles in the video that plays (PR #161). Cameras of other vendors (ONVIF) are in the discovery list, with a badge; nothing signs in to them (PR #159). Details above |
| v1.5.14 | 2026-12-31 | **Search IP range** finds possible cameras in networks that the automatic search does not reach, up to 65536 addresses (PR #157). Details above |
| v1.5.13 | 2026-12-31 | **Security:** the player no longer has `three@0.84.0` built in, which has a high-severity advisory and was not used (PR #155); its main file is 24% smaller. Details above |
| v1.5.12 | 2026-12-31 | **Search for cameras of other vendors** over ONVIF, off by default, in a list of their own (PR #153). Not tested with real cameras or on Windows yet. Details above |
| v1.5.11 | 2026-12-30 | **Choose which cameras the 2×2 / 3×3 view shows**; the choice is remembered (PR #151). Not tested with real cameras yet. Details above |
| v1.5.10 | 2026-12-30 | **Fixes:** Live video of some cameras stuttered on some connections, because frames were shown too late or not at all (PR #149); an AI app that asked often was told too early that a camera is gone (PR #147). Details above |
| v1.5.9 | 2026-12-30 | **Fix:** AI apps and the desktop notifications told about cameras that do not exist, because some packets on the discovery port were read as cameras (PR #144). Details above |
| v1.5.8 | 2026-12-30 | **Fixes** for two problems found with real cameras (PR #140): an AI app could wait minutes for changed cameras when the desktop notifications began at the same moment; Connect in Playback without a picked time showed an error, and Play stayed disabled. Both tested with real cameras. Details above |
| v1.5.7 | 2026-12-30 | **Less memory with several HTTPS cameras**: a window needs two native host processes instead of two for each camera (PR #133); AI apps see the snapshots that you share with them, off by default (#134). Both tested with real cameras. Details above |
| v1.5.6 | 2026-12-30 | **Desktop notification** when a camera is added, disappears or changes (PR #129); AI apps read the results of Check devices, when allowed (#130), and learn what changed while nothing was watching (#128). **Fix:** playback times could be off by the camera's time zone (#132). All tested with real cameras after the release. Details above |
| v1.5.5 | 2026-12-30 | **Fix: the page could freeze** while cameras signed in, and a reload could hang the tab (PR #126); for AI apps: a connection test and a ready command for Claude Code (#125); a warning before an account is saved without HTTPS (#124). Details above |
| v1.5.4 | 2026-12-29 | **HTTP cameras connect again in the extension** (PR #107); **saved device accounts**, encrypted, with an optional check after the browser starts (#111, #120, #121); the channels of one camera in the video panel (#109); 3×3 view (#115); snapshots in the installation report (#110); a sortable Check devices table (#122); for AI apps: settings to copy without a token, an HTTP address, problems and changes in the camera list (#105, #113, #116–#119). Run `install-host` again after updating. Details above |
| v1.5.3 | 2026-12-29 | **2×2 view**: the live video of four listed cameras at once, page by page (PR #96, #97); a webhook for added and gone devices in the Node.js server (#98); an MCP server for AI apps (#101); several channels of one camera at once (#103). None of them is tested with real cameras yet. Details above |
| v1.5.2 | 2026-12-29 | **Camera tour**: the live video of the listed cameras one after another (PR #94); extension description and toolbar menu in 20 languages (#93). Details above |
| v1.5.1 | 2026-12-29 | **Test network**: open ports and response time of the listed devices, without a login (PR #91); devices without a password, HTTP access and older firmware are marked (#90). Run `install-host` again after updating. Details above |
| v1.5.0 | 2026-12-28 | **Check devices**: model, firmware, storage, recording setup and clock of several devices at once, in the extension (PR #88). Details above |
| v1.4.2 | 2026-12-28 | Live video no longer stands still when a camera's audio clock is far from its video clock (`@melchi45/rtsp-over-websocket` 1.1.21) |
| v1.4.1 | 2026-12-28 | Play and Stop work right after a channel change (PR #84); installation report from the discovery list (#83); the native host is registered with a double-click on Windows (#82). Details above |
| v1.4.0 | 2026-12-28 | First release whose zip finds devices without the source tree (PR #78); Windows zip without Node.js (#79); 20 languages, saved devices, bookmarks, event history, discovery checks and CSV export, shortcuts; the old page is gone. Details above |
| v1.3.5 | 2026-12-24 | Help for an https camera whose certificate is rejected (PR #49); double-click an event-list entry to play it (#50); README install and usage guides (#51); roadmap (#52–#54) |
| v1.3.4 | 2026-12-24 | Web demo falls back to the native host's local WebSocket discovery server (PR #44); option to open the window when the browser starts (#45); event-timeline CI fix on UTC runners (#46); README screenshots recaptured in Edge Canary (#47) |
| v1.3.3 | 2026-12-23 | Playback times in the device's wall clock whatever the browser's zone, timeline double-click plays what was double-clicked (PR #40); timeline matched to the approved design on a real camera (#41); dependency security bumps: vite, ws, moment, the express chain, source-map-js (#42) |
| v1.3.2 | 2026-12-23 | Playback timeline redesign: one-row toolbar, day-minimap overview, rule rows with event type and count, hover cards, event list with previous/next event (PR #32–#34); opt-in local WebSocket discovery server in the native host (#39) |
| v1.3.1 | 2026-12-22 | Playback time selection against a running stream, Stop keeps a newer pick, item picked under the pointer (PR #28); fullscreen follows the player (#29); `@melchi45/rtsp-over-websocket` 1.1.20 with its fullscreen and stop/play resume fixes, page workarounds removed (#30) |
| v1.3.0 | 2026-12-22 | GitHub Pages web demo with the extension's device list (PR #11–#13); port/HTTPS lock for `https://` pages (#14); ONVIF event toasts, log tab dock under the video, Control panel connection card and tabs, stall-only stream loader (#15–#19); label-above connection form, I Frame Only toggle, `@melchi45/rtsp-over-websocket` 1.1.19 (#21); Playback efficiency and layout: per-frame work coalesced, stale replies dropped, in-place timeline with a search cache, presets separate from zoom, collapsible calendar, timeline under the video (#22); test-leak fix and Claude PR review workflows (#23, #24); Playback widens the left column, Capture modal fits its image, roadmap (#25) |
| v1.2.7 | 2026-12-15 | Log panel search, file archive and settings dashboard; SIP calls; ONVIF event overlays; fisheye dewarp; CI with unit tests; discovery results in the extension's Discovery log |
| v1.2.6 | 2026-09-09 | Release version taken from the tag itself |
| v1.2.4 | 2026-09-09 | Log panels capped (fixes a ~9 GB leak); Audio Transcode Type; release workflows merged into `release.yml` |
| v1.2.2 | 2026-09-07 | `npm run build` chains the `src/shared-v2/` build; favicon |
| v1.2.1 | 2026-09-04 | Dynamic split layout (orientation-aware video and control panes) |
| v1.2.0 | 2026-09-03 | `src/shared-v2/` UI ships: dynamic split layout, mobile layout, Playback timing and timezone fixes |
| v1.0.2 | 2026-08-26 | Native host install registers Edge alongside Chrome |
| v1.0.1 | 2026-08-25 | Native-host proxy for untrusted TLS certificates |
| v1.0.0 | 2026-08-12 | First release |

### Next

v1.5.25 is the latest version. **The next release comes when another stage of the [release stages](ROADMAP.md#release-stages) is complete**, not with each merged change. It is cut by bumping
`package.json` in a PR and, after the merge, creating the `v<version>` tag on `main` in one of two ways:

- **On github.com** (works on a phone): **Releases → Draft a new release**, type the new tag `v<version>`,
  target `main`, **Generate release notes**, **Publish release**.
- **With git**: `git tag -a v<version> origin/main -m "v<version>"` and `git push origin v<version>`.

`release.yml` runs on the new tag, not on the merge. It attaches the zips to the release after some
minutes: first the normal one, then the Windows one.

### Planned (roadmap)

Open items are done in six stages, with one release for each: 1. recording complete (v1.5.20), 2. watching several cameras, 3. seeing the state of a site, 4. setting up devices,
5. camera functions and AI, 6. reaching more people. [ROADMAP.md](ROADMAP.md#release-stages) lists the items of each stage and what they need. Each item links to its details there, with
what is still undecided. Finished items stay in the table with
their release and pull request; what changed is described in the milestones above.

**Status**: *Proposed* (not started), 🔶 (partly done), ✅ *Done* (merged; the
version is the release that has it, or will have it).

**Track** groups items by the direction they serve, so a direction can be picked as a whole:
*Installer* (commissioning devices on site), *Monitoring* (watching and reviewing video and
events), *Integration* (use from other programs), *Common* (any direction) and *Foundation*
(maintenance, distribution, security, release).

| ID | Area | Track | Item | Undecided | Status |
|---|---|---|---|---|---|
| [F1](ROADMAP.md#f1-device-network-setup-over-udp-ip-installer) | Feature | Installer | Device network setup over UDP: IP/subnet/gateway/ports/DHCP, first password, batch IP assignment | SUNAPI IP Installer document; test device | Proposed; stage 4 |
| F2 | Feature | Installer | Export the discovery list as CSV | — | ✅ Done, v1.4.0 ([PR #59](https://github.com/melchi45/wisenet-camera-discovery/pull/59)) |
| F3 | Feature | Installer | Discovery list checks: new/gone devices, IP conflicts, other subnet, factory default IP | — | ✅ Done, v1.4.0 ([PR #62](https://github.com/melchi45/wisenet-camera-discovery/pull/62), [PR #66](https://github.com/melchi45/wisenet-camera-discovery/pull/66)) |
| F4 | Feature | Installer | Batch device check: firmware, model, storage, recording setup and clock of selected devices | — | ✅ Done, v1.5.0 ([PR #88](https://github.com/melchi45/wisenet-camera-discovery/pull/88)), sorting v1.5.4 ([PR #122](https://github.com/melchi45/wisenet-camera-discovery/pull/122)) |
| [F5](ROADMAP.md#f5-multi-camera-view) | Feature | Monitoring | Multi-camera view (2×2 / 3×3) | Playback | 🔶 2×2 Live view done, v1.5.3 ([PR #96](https://github.com/melchi45/wisenet-camera-discovery/pull/96), [PR #97](https://github.com/melchi45/wisenet-camera-discovery/pull/97)); 3×3 done, v1.5.4 ([PR #115](https://github.com/melchi45/wisenet-camera-discovery/pull/115)); choosing the cameras, v1.5.11 ([PR #151](https://github.com/melchi45/wisenet-camera-discovery/pull/151)); Playback proposed; stage 5 |
| [F6](ROADMAP.md#f6-ptz-control) | Feature | Monitoring | PTZ control and presets | Control surface; verified models | Proposed; stage 5 |
| F7 | Feature | Monitoring | Export a playback range to a file ([requirements](docs/recording/SRS.md)) | — | ✅ Done, v1.5.20 ([PR #177](https://github.com/melchi45/wisenet-camera-discovery/pull/177)); not tried with a real camera |
| [F8](ROADMAP.md#f8-wider-discovery) | Feature | Installer | Wider discovery: ONVIF WS-Discovery, IP-range scan across subnets | Test with real cameras | 🔶 ONVIF done, v1.5.12 ([PR #153](https://github.com/melchi45/wisenet-camera-discovery/pull/153)); IP range done, v1.5.14 ([PR #157](https://github.com/melchi45/wisenet-camera-discovery/pull/157)) |
| [F9](ROADMAP.md#f9-ui-languages-phase-2) | Feature | Common | UI languages, phase 2: event names, RTL | Log lines and device messages; native review; RTL | 🔶 Page done, v1.4.0 ([PR #58](https://github.com/melchi45/wisenet-camera-discovery/pull/58), [PR #65](https://github.com/melchi45/wisenet-camera-discovery/pull/65), [PR #67](https://github.com/melchi45/wisenet-camera-discovery/pull/67), [PR #71](https://github.com/melchi45/wisenet-camera-discovery/pull/71), [PR #93](https://github.com/melchi45/wisenet-camera-discovery/pull/93)); rest proposed; stage 6 |
| [F10](ROADMAP.md#f10-firefox-extension) | Feature | Common | Firefox extension | Demand; native host registration for Firefox | Proposed; stage 6 |
| [F11](ROADMAP.md#f11-optional-saved-device-credentials) | Feature | Common | Optional saved device accounts, encrypted with a key file, after a successful device check | DPAPI or a master password | 🔶 Key file, saving from Check devices and Connect, check at the start done, v1.5.4 ([PR #111](https://github.com/melchi45/wisenet-camera-discovery/pull/111), [PR #120](https://github.com/melchi45/wisenet-camera-discovery/pull/120), [PR #121](https://github.com/melchi45/wisenet-camera-discovery/pull/121)); rest proposed; stage 6 |
| [F12](ROADMAP.md#f12-background-event-alerts) | Feature | Monitoring | Background event alerts as desktop notifications | — | ✅ Done, v1.5.21 ([PR #182](https://github.com/melchi45/wisenet-camera-discovery/pull/182)); not tried with a real camera |
| [F13](ROADMAP.md#f13-device-status-dashboard) | Feature | Monitoring | Device status dashboard: storage, recording, uptime | SUNAPI calls for uptime and recording now (unconfirmed) | 🔶 Storage, recording setup and clock, v1.5.22 ([PR #186](https://github.com/melchi45/wisenet-camera-discovery/pull/186)); uptime and recording now proposed; stage 5 |
| [F14](ROADMAP.md#f14-time-synchronization-check) | Feature | Installer | Time synchronization check: clock offset, NTP | Time zone; a real device | 🔶 Shown by the device check, v1.5.0 ([PR #88](https://github.com/melchi45/wisenet-camera-discovery/pull/88)); setting merged ([PR #190](https://github.com/melchi45/wisenet-camera-discovery/pull/190)), stage 4 |
| F15 | Feature | Installer | Installation report (HTML/PDF) with device details and a snapshot | — | ✅ Done: report v1.4.1 ([PR #83](https://github.com/melchi45/wisenet-camera-discovery/pull/83)), snapshot v1.5.4 ([PR #110](https://github.com/melchi45/wisenet-camera-discovery/pull/110)) |
| [F16](ROADMAP.md#f16-nvr-channels-in-the-discovery-views) | Feature | Monitoring | NVR channels in the table and Star Topology | A real recorder to check with | 🔶 Live, v1.5.22 ([PR #188](https://github.com/melchi45/wisenet-camera-discovery/pull/188)), not checked with a real recorder; recordings proposed; stage 5 |
| [F17](ROADMAP.md#f17-ai-metadata-search-in-playback) | Feature | Monitoring | AI metadata search in Playback (person, vehicle, …) | Supported models; SUNAPI calls (unconfirmed) | Proposed; stage 5 |
| [F18](ROADMAP.md#f18-device-configuration-backup-and-restore) | Feature | Installer | Device configuration backup and restore | Full backup by the device (`configbackup`, not documented); a real device | 🔶 Time and video done, v1.5.23 ([PR #192](https://github.com/melchi45/wisenet-camera-discovery/pull/192)); stage 4 |
| F19 | Feature | Common | Device favorites and groups by site, kept when not discovered | — | ✅ Done, v1.4.0 ([PR #66](https://github.com/melchi45/wisenet-camera-discovery/pull/66)) |
| F20 | Feature | Common | Player keyboard shortcuts | — | ✅ Done, v1.4.0 ([PR #62](https://github.com/melchi45/wisenet-camera-discovery/pull/62)) |
| [F21](ROADMAP.md#f21-new-device-setup-wizard) | Feature | Installer | New device setup wizard: password → IP → time → profile | Required steps; skipping | Proposed; stage 4 |
| [F22](ROADMAP.md#f22-focus-and-zoom-assist) | Feature | Installer | Focus and zoom assist for motorized lenses | Supported models; SUNAPI calls (unconfirmed) | Proposed; stage 5 |
| [F23](ROADMAP.md#f23-batch-video-settings) | Feature | Installer | Batch video settings: codec, resolution, bitrate, frame rate | Real camera; ranges of each model | 🔶 Done, v1.5.23 ([PR #191](https://github.com/melchi45/wisenet-camera-discovery/pull/191)); stage 4 |
| [F24](ROADMAP.md#f24-firmware-check-and-batch-upgrade) | Feature | Installer | Firmware check and batch upgrade | Firmware source; failure recovery | Proposed; stage 4 |
| [F25](ROADMAP.md#f25-network-diagnostics) | Feature | Installer | Network diagnostics: response time, port reachability, bandwidth | — | ✅ Ports and response time done, v1.5.1 ([PR #91](https://github.com/melchi45/wisenet-camera-discovery/pull/91)); bandwidth per stream, v1.5.22 ([PR #187](https://github.com/melchi45/wisenet-camera-discovery/pull/187)), not compared on a real camera |
| [F26](ROADMAP.md#f26-security-check-report) | Feature | Installer | Security check report: no password, HTTP only, old firmware | Services that could be off; list of released firmware | 🔶 Checks without a login done, v1.5.1 ([PR #90](https://github.com/melchi45/wisenet-camera-discovery/pull/90)); the rest proposed; stage 5 |
| [F27](ROADMAP.md#f27-camera-certificate-management) | Feature | Common | Camera certificate management (install a trusted certificate) | SUNAPI support (unconfirmed); certificate source | Proposed; stage 4 |
| F28 | Feature | Monitoring | Event history and CSV export | — | ✅ Done, v1.4.0 ([PR #62](https://github.com/melchi45/wisenet-camera-discovery/pull/62)) |
| F29 | Feature | Monitoring | Camera tour (cycle cameras) | — | ✅ Done, v1.5.2 ([PR #94](https://github.com/melchi45/wisenet-camera-discovery/pull/94)) |
| F30 | Feature | Monitoring | Playback bookmarks with notes | — | ✅ Done, v1.4.0 ([PR #66](https://github.com/melchi45/wisenet-camera-discovery/pull/66)) |
| F31 | Feature | Monitoring | Evidence export with hash and device/time details ([requirements](docs/recording/SRS.md)) | — | ✅ Done, v1.5.20 ([PR #176](https://github.com/melchi45/wisenet-camera-discovery/pull/176)) |
| [F32](ROADMAP.md#f32-wider-local-api) | Feature | Integration | Wider local API: device status and events over the local WebSocket server | Message schema; access control | Proposed; stage 6 |
| [F33](ROADMAP.md#f33-forward-events-and-discovery-changes) | Feature | Integration | Forward events and discovery changes to a webhook or MQTT | MQTT; results of the video analysis | 🔶 Webhook of the Node.js server, v1.5.3 ([PR #98](https://github.com/melchi45/wisenet-camera-discovery/pull/98)); of the extension, with camera events, merged ([PR #222](https://github.com/melchi45/wisenet-camera-discovery/pull/222)); MQTT proposed; stage 6 |
| F34 | Feature | Integration | Command-line tool (`wisenet-discover`, `--json`/`--csv`) | — | ✅ Done, v1.4.0 ([PR #59](https://github.com/melchi45/wisenet-camera-discovery/pull/59)) |
| [F35](ROADMAP.md#f35-desktop-app) | Feature | Common | Desktop app instead of extension + native host | D1 or this; fate of the extension and web demo | Proposed |
| F36 | Feature | Monitoring | Several channels of one multi-sensor camera at once, from `attributes.cgi`'s `MaxChannel` | — | ✅ Done, v1.5.3 ([PR #103](https://github.com/melchi45/wisenet-camera-discovery/pull/103)); F38 replaces its dialog |
| [F37](ROADMAP.md#f37-mcp-server-for-the-discovered-cameras) | Feature | Integration | MCP server: AI apps read the list and details of the discovered cameras | See [MCP server roadmap](#mcp-server-roadmap-planned) | ✅ Read-only stdio server done, v1.5.3 ([PR #101](https://github.com/melchi45/wisenet-camera-discovery/pull/101)), settings to copy, v1.5.4 ([PR #105](https://github.com/melchi45/wisenet-camera-discovery/pull/105)), HTTP address, v1.5.4 ([PR #118](https://github.com/melchi45/wisenet-camera-discovery/pull/118)), last step, v1.5.7 ([PR #134](https://github.com/melchi45/wisenet-camera-discovery/pull/134)) |
| [F38](ROADMAP.md#f38-multi-channel-playback) | Feature | Monitoring | Multi-channel playback: the channels of one device together, with one set of controls | Playback in sync: needs a multi-channel device with recordings; NVR | 🔶 Live done, v1.5.4 ([PR #109](https://github.com/melchi45/wisenet-camera-discovery/pull/109)); Playback proposed; stage 5 |
| [F39](ROADMAP.md#f39-tell-ai-apps-about-changed-cameras) | Feature | Integration | AI apps learn over MCP which cameras were added, disappeared or changed | Serial number and firmware need a login | 🔶 Tool `list_changes` and MCP events done, v1.5.4 ([PR #113](https://github.com/melchi45/wisenet-camera-discovery/pull/113)); changes from while nothing was watching, v1.5.6 ([PR #128](https://github.com/melchi45/wisenet-camera-discovery/pull/128)); desktop notification, v1.5.6 ([PR #129](https://github.com/melchi45/wisenet-camera-discovery/pull/129)); rest proposed |
| [F40](ROADMAP.md#f40-video-analysis) | Feature | Monitoring | Video analysis on the PC: people, vehicles, zones, lines, rules ([requirements](docs/video-analysis/SRS.md), [design](docs/video-analysis/DESIGN.md)) | A camera with AI analytics for phase 3 | 🔶 Boxes and counts (v1.5.15), zones and rules (v1.5.16, [PR #162](https://github.com/melchi45/wisenet-camera-discovery/pull/162)) and the multi-camera view (v1.5.21, [PR #180](https://github.com/melchi45/wisenet-camera-discovery/pull/180)) done ([PR #161](https://github.com/melchi45/wisenet-camera-discovery/pull/161)); stage 2 |
| [F41](ROADMAP.md#f41-recording-to-mp4-or-mpeg-dash) | Feature | Monitoring | Recording video and audio of chosen cameras to a folder, as MP4 or MPEG-DASH ([requirements](docs/recording/SRS.md)) | Recording with the window closed | 🔶 MP4 ([PR #163](https://github.com/melchi45/wisenet-camera-discovery/pull/163)) and MPEG-DASH ([PR #166](https://github.com/melchi45/wisenet-camera-discovery/pull/166)) of the live video done, v1.5.17; several cameras at once, v1.5.18 ([PR #168](https://github.com/melchi45/wisenet-camera-discovery/pull/168)); set times and deleting old ones, only on events ([PR #175](https://github.com/melchi45/wisenet-camera-discovery/pull/175)), v1.5.19 ([PR #173](https://github.com/melchi45/wisenet-camera-discovery/pull/173)) |
| F42 | Feature | Monitoring | Layout buttons at the video while Several channels plays | — | ✅ 1×1, 2×2, 3×3, v1.5.17 ([PR #167](https://github.com/melchi45/wisenet-camera-discovery/pull/167)); 1×2, 2×1, 1+3, 1+5, v1.5.21 ([PR #178](https://github.com/melchi45/wisenet-camera-discovery/pull/178)); nine channels not tried with a real camera |
| [F43](ROADMAP.md#f43-compatibility-check-with-real-cameras) | Feature | Installer | Compatibility check: what works on a real camera, read only, with a file to pass on | Which answers can hold personal data | ✅ Done, v1.5.24 ([PR #207](https://github.com/melchi45/wisenet-camera-discovery/pull/207)); reports of real cameras are awaited |
| [F44](ROADMAP.md#f44-standard-settings) | Feature | Installer | Standard settings: which cameras differ from it, and setting them right | Standards for groups or models | ✅ Done, v1.5.24 ([PR #208](https://github.com/melchi45/wisenet-camera-discovery/pull/208)) |
| [F45](ROADMAP.md#f45-picture-problems) | Feature | Monitoring | Picture problems: black, blurred, frozen or turned cameras | Thresholds; day and night | ✅ Done, v1.5.24 ([PR #209](https://github.com/melchi45/wisenet-camera-discovery/pull/209)); real cameras by day and night to try |
| [F46](ROADMAP.md#f46-recorded-files) | Feature | Monitoring | Recorded files: find, play, save a part, check evidence | Recordings of real cameras to try | ✅ Done, v1.5.25 ([PR #216](https://github.com/melchi45/wisenet-camera-discovery/pull/216)) |
| [F47](ROADMAP.md#f47-storage-calculator) | Feature | Installer | Storage calculator: days on a disk, or the disk for the days | — | ✅ Done, v1.5.24 ([PR #206](https://github.com/melchi45/wisenet-camera-discovery/pull/206)) |
| [F48](ROADMAP.md#f48-outage-history-and-reports) | Feature | Monitoring | Outage history and weekly or monthly reports | A report made by itself each week | ✅ Done, v1.5.24 ([PR #211](https://github.com/melchi45/wisenet-camera-discovery/pull/211)) |
| [F49](ROADMAP.md#f49-search-for-people-and-vehicles) | Feature | Playback | Search recordings for people and vehicles by time, zone and camera | Recordings of real cameras to try | ✅ Done, v1.5.25 ([PR #217](https://github.com/melchi45/wisenet-camera-discovery/pull/217), [PR #218](https://github.com/melchi45/wisenet-camera-discovery/pull/218)) |
| [F50](ROADMAP.md#f50-copies-with-people-hidden) | Feature | Playback | Copies of recordings with people hidden, checked by the user before saving | Recordings of real cameras to try | ✅ Done, v1.5.25 ([PR #219](https://github.com/melchi45/wisenet-camera-discovery/pull/219)) |
| [F51](ROADMAP.md#f51-floor-plan) | Feature | Monitoring | Floor plan with the cameras and their state | The direction a camera looks in | ✅ Done, v1.5.24 ([PR #212](https://github.com/melchi45/wisenet-camera-discovery/pull/212)) |
| [F52](ROADMAP.md#f52-live-of-other-onvif-cameras) | Feature | Monitoring | Live of other vendors' ONVIF cameras | Cameras of several vendors to try | ✅ Merged ([PR #223](https://github.com/melchi45/wisenet-camera-discovery/pull/223)); stage 5 |
| [F53](ROADMAP.md#f53-installation-checklist) | Feature | Installer | Installation checklist per camera, in the installation report | Own checklist items | ✅ Done, v1.5.24 ([PR #213](https://github.com/melchi45/wisenet-camera-discovery/pull/213)) |
| [F54](ROADMAP.md#f54-pixel-density) | Feature | Installer | Pixel density: is it enough to identify a person or read a plate | Lens distortion | ✅ Done, v1.5.24 ([PR #215](https://github.com/melchi45/wisenet-camera-discovery/pull/215)) |
| [F55](ROADMAP.md#f55-time-lapse) | Feature | Playback | Time-lapse from snapshots at set intervals | Channels of an NVR with a real one | ✅ Done, v1.5.25 ([PR #220](https://github.com/melchi45/wisenet-camera-discovery/pull/220)) |
| [F56](ROADMAP.md#f56-update-to-a-new-version) | Feature | Common | Tell about a new version, and update with a button through the native host | Signing key; Edge and Windows; before or after a store listing | 🔶 Tells, v1.5.24 ([PR #205](https://github.com/melchi45/wisenet-camera-discovery/pull/205)); the button is stage 6 |
| [F57](ROADMAP.md#f57-find-more-in-crowded-and-distant-pictures) | Feature | Monitoring | Video analysis: find more people and vehicles in crowded and distant pictures | Allowed load; a test set of real cameras | 🔶 Parts merged ([PR #196](https://github.com/melchi45/wisenet-camera-discovery/pull/196)); stage 9 |
| [F58](ROADMAP.md#f58-choice-of-the-analysis-model) | Feature | Monitoring | Video analysis: choice of the model in the settings | How a model gets to the PC | 🔶 Done, v1.5.23 ([PR #196](https://github.com/melchi45/wisenet-camera-discovery/pull/196)); stage 9 |
| [F59](ROADMAP.md#f59-video-analysis-on-the-graphics-card) | Feature | Monitoring | Video analysis on the graphics card: WebGPU, later CUDA through the native host | Speed on a real PC; CUDA on Windows | 🔶 WebGPU done, v1.5.23 ([PR #196](https://github.com/melchi45/wisenet-camera-discovery/pull/196)); CUDA proposed; stage 9 |
| [F60](ROADMAP.md#f60-the-same-person-on-several-cameras) | Feature | Monitoring | Suggest the same person on several cameras, by clothes and shape, without faces | A check with two real cameras | 🔶 Done, v1.5.23 ([PR #199](https://github.com/melchi45/wisenet-camera-discovery/pull/199)); stage 9 |
| [F61](ROADMAP.md#f61-results-of-the-video-analysis-for-ai-apps) | Feature | Monitoring | Results of the video analysis for AI apps over MCP, while it runs | As MCP events (beta) | 🔶 Done, v1.5.23 ([PR #197](https://github.com/melchi45/wisenet-camera-discovery/pull/197)); stage 9 |
| [F62](ROADMAP.md#f62-connect-to-the-analysis-server-loitering_tracking) | Feature | Monitoring | Connect to the analysis server `loitering_tracking` (CUDA, loitering) | – | ❌ Dropped (2027-01-01) |
| [F63](ROADMAP.md#f63-unusual-behavior-with-models-from-nn_analysis) | Feature | Monitoring | Unusual numbers of people and vehicles at an hour | Numbers of real cameras; public holidays | ✅ Done, v1.5.25 ([PR #221](https://github.com/melchi45/wisenet-camera-discovery/pull/221)) |
| [F64](ROADMAP.md#f64-a-c-program-behind-the-extension-edge-and-chrome) | Feature | Monitoring | A C++ program behind the extension in Edge and Chrome, e.g. `NN_Analysis` with CUDA | A Windows PC to try it; a signature for the program | ✅ Done with F65, v1.5.23 |
| [F65](ROADMAP.md#f65-ask-an-ai-on-this-pc-about-the-cameras-nn_analysis) | Feature | Monitoring | A prompt panel: requests in plain words, answered by `NN_Analysis` on this PC | – | ✅ Done, v1.5.23 ([PR #204](https://github.com/melchi45/wisenet-camera-discovery/pull/204)) |
| [F66](ROADMAP.md#f66-ask-another-ai-service) | Feature | Monitoring | The same with Claude, Gemini, ChatGPT, Muse or another service | Keys of the owner to try them | ✅ Done, v1.5.23 ([PR #204](https://github.com/melchi45/wisenet-camera-discovery/pull/204)), tested with a stand-in |
| [F67](ROADMAP.md#f67-ways-of-walking-and-the-order-of-events) | Feature | Monitoring | Ways of walking, and sequences of events that never came before, with models trained by `NN_Analysis` | Whether it is wanted; labelled tracks | Proposed; no stage |
| M1 | Maintenance | Foundation | Retire `src/shared/`, the page that `src/shared-v2/` replaced | — | ✅ Done, v1.4.0 ([PR #73](https://github.com/melchi45/wisenet-camera-discovery/pull/73), [PR #74](https://github.com/melchi45/wisenet-camera-discovery/pull/74), [PR #75](https://github.com/melchi45/wisenet-camera-discovery/pull/75)) |
| M2 | Maintenance | Foundation | Extension-target Playwright tests (native host, `chrome.*`, web demo bridge) | — | ✅ Done, v1.4.0 ([PR #70](https://github.com/melchi45/wisenet-camera-discovery/pull/70)) |
| M3 | Maintenance | Foundation | Split `MEMORY.md` and `CLAUDE.md` | — | ✅ Done, v1.4.0 ([PR #69](https://github.com/melchi45/wisenet-camera-discovery/pull/69), [PR #77](https://github.com/melchi45/wisenet-camera-discovery/pull/77)) |
| M4 | Maintenance | Foundation | Replace dated libraries: `vis` → `vis-network`, `moment` → `Intl` | — | ✅ Done, v1.4.0 ([PR #64](https://github.com/melchi45/wisenet-camera-discovery/pull/64), [PR #75](https://github.com/melchi45/wisenet-camera-discovery/pull/75)) |
| M5 | Maintenance | Foundation | Stricter type checking (`strict`) and a linter | — | ✅ Done, v1.4.0 ([PR #62](https://github.com/melchi45/wisenet-camera-discovery/pull/62), [PR #68](https://github.com/melchi45/wisenet-camera-discovery/pull/68), [PR #76](https://github.com/melchi45/wisenet-camera-discovery/pull/76)) |
| M6 | Maintenance | Foundation | Windows CI and native host tests | — | ✅ Done, v1.4.0 ([PR #63](https://github.com/melchi45/wisenet-camera-discovery/pull/63)) |
| M7 | Maintenance | Foundation | Automated dependency updates (Dependabot) | — | ✅ Done, v1.4.0 ([PR #59](https://github.com/melchi45/wisenet-camera-discovery/pull/59)) |
| M8 | Maintenance | Monitoring | Up to a third of the frames of a PNM-C32083RVQ were not shown on some connections | — | ✅ Done, v1.5.10 ([PR #149](https://github.com/melchi45/wisenet-camera-discovery/pull/149), [rtsp-over-websocket PR #11](https://github.com/melchi45/rtsp-over-websocket/pull/11)) |
| M9 | Maintenance | Foundation | One native host process for several tiles | — | ✅ Done, v1.5.7 ([PR #133](https://github.com/melchi45/wisenet-camera-discovery/pull/133)) |
| M10 | Maintenance | Integration | An AI app's change watch stays without a result for minutes when it starts together with the desktop notifications | — | ✅ Done, v1.5.8 ([#137](https://github.com/melchi45/wisenet-camera-discovery/issues/137), [PR #140](https://github.com/melchi45/wisenet-camera-discovery/pull/140)) |
| M11 | Maintenance | Monitoring | Connect in Playback without a picked time: error popup, then Play stays disabled | — | ✅ Done, v1.5.8 ([#138](https://github.com/melchi45/wisenet-camera-discovery/issues/138), [PR #140](https://github.com/melchi45/wisenet-camera-discovery/pull/140)) |
| M12 | Maintenance | Foundation | Build on Windows without Node's warning `DEP0190` (arguments passed to a shell) | — | ✅ Done, v1.5.21 ([PR #181](https://github.com/melchi45/wisenet-camera-discovery/pull/181)) |
| M13 | Maintenance | Monitoring | A recorded MP4 file does not play when the video played for a while before Record: the picture begins many seconds late | — | ✅ Done, v1.5.21 ([#183](https://github.com/melchi45/wisenet-camera-discovery/issues/183), [PR #185](https://github.com/melchi45/wisenet-camera-discovery/pull/185)); a long session with a real camera not tried |
| [D1](ROADMAP.md#d1-native-host-without-a-separate-nodejs-install) | Distribution | Foundation | Native host without a separate Node.js install (single executable or installer) | Code signing; installer | 🔶 Executable for Windows done, v1.4.0; double-click registration after it ([PR #79](https://github.com/melchi45/wisenet-camera-discovery/pull/79), [PR #82](https://github.com/melchi45/wisenet-camera-discovery/pull/82)); signing and installer proposed; stage 6 |
| [D2](ROADMAP.md#d2-store-listing) | Distribution | Foundation | Edge Add-ons / Chrome Web Store listing | Visibility; keeping the extension ID | Proposed; stage 6 |
| [D3](ROADMAP.md#d3-npm-package-visibility) | Distribution | Integration | npm package visibility | Public or not | Proposed; stage 6 |
| D4 | Distribution | Integration | npm package API: TypeScript types, a root that doesn't start discovery on `require()` | — | ✅ Done, v1.4.0 ([PR #59](https://github.com/melchi45/wisenet-camera-discovery/pull/59)) |
| D5 | Distribution | Foundation | Native host uninstall script | — | ✅ Done, v1.4.0 ([PR #57](https://github.com/melchi45/wisenet-camera-discovery/pull/57)) |
| D6 | Distribution | Foundation | Supported Node.js versions (`engines`, CI matrix) | — | ✅ Done, v1.4.0 ([PR #57](https://github.com/melchi45/wisenet-camera-discovery/pull/57)) |
| S1 | Security | Foundation | Vulnerable player dependencies: `three@0.84.0` (high), bundled but unused; `fast-xml-parser` (moderate) | — | ✅ `fast-xml-parser` done ([PR #87](https://github.com/melchi45/wisenet-camera-discovery/pull/87)); `three` removed, v1.5.13 ([PR #155](https://github.com/melchi45/wisenet-camera-discovery/pull/155), player 1.1.23, [rtsp-over-websocket PR #12](https://github.com/melchi45/rtsp-over-websocket/pull/12)) |
| S2 | Security | Foundation | Narrower extension permissions: unused `clipboardRead`/`notifications` removed | — | ✅ Done, v1.4.0 ([PR #57](https://github.com/melchi45/wisenet-camera-discovery/pull/57)) |
| R1 | Release | Foundation | Release v1.3.5 and refresh the README milestones | — | ✅ Done, v1.3.5 ([PR #55](https://github.com/melchi45/wisenet-camera-discovery/pull/55)) |

### MCP server roadmap (planned)

The steps of F37. All are done, and all are read-only. Details:
[docs/mcp-server.md](docs/mcp-server.md#roadmap-planned).

| ID | Item | Undecided | Status |
|---|---|---|---|
| [MCP-1](docs/mcp-server.md#mcp-1-http-address-served-by-the-extension) | HTTP address served by the extension (`http://127.0.0.1:47711/mcp`), for apps that cannot start a program | — | ✅ Done, v1.5.4 ([PR #118](https://github.com/melchi45/wisenet-camera-discovery/pull/118)) |
| [MCP-2](docs/mcp-server.md#mcp-2-register-command-to-copy) | Copy the ready `claude mcp add` command from ⚙️ Settings | — | ✅ Done, v1.5.5 ([PR #125](https://github.com/melchi45/wisenet-camera-discovery/pull/125)) |
| [MCP-3](docs/mcp-server.md#mcp-3-results-of-the-last-device-check) | Model, firmware, storage, recording setup and clock from the last device check | — | ✅ Done, v1.5.6, tool `list_device_checks` ([PR #130](https://github.com/melchi45/wisenet-camera-discovery/pull/130)) |
| [MCP-4](docs/mcp-server.md#mcp-4-findings-about-the-list) | Findings: IP conflicts, other subnet, factory default IP, no password | — | ✅ Done, v1.5.4, tool `find_problems` ([PR #116](https://github.com/melchi45/wisenet-camera-discovery/pull/116)) |
| [MCP-5](docs/mcp-server.md#mcp-5-new-and-gone-devices) | New, gone and changed devices | — | ✅ Done, v1.5.4, as F39 ([PR #113](https://github.com/melchi45/wisenet-camera-discovery/pull/113)) |
| [MCP-6](docs/mcp-server.md#mcp-6-reachability-test) | Reachability test of a discovered device's ports | — | ✅ Done, v1.5.5, tool `test_connection` ([PR #125](https://github.com/melchi45/wisenet-camera-discovery/pull/125)) |
| [MCP-7](docs/mcp-server.md#mcp-7-snapshot-of-a-camera) | Snapshot of a camera, off at first: only pictures that the user took and shared | — | ✅ Done, v1.5.7, tool `get_snapshot` ([PR #134](https://github.com/melchi45/wisenet-camera-discovery/pull/134)) |

# Main GUI
Click the extension's toolbar icon to open the installer window. The discovery list fills in as
devices answer; pick a row, enter the password and click **Connect** to see the device summary and
its live video:

![Chrome extension window: discovery list, connected camera and live video](docs/images/chrome-extension.png)

This code is very simple example for Hanwha IP Camera discover on Chrome Browser using Chrome Extension API.

### Playback

Switch **Play Type** to **Playback**. A calendar marks the days with recordings; pick a day to load
its recording timeline under the video: a "Day overview" strip to zoom with, one lane per event
rule, and the event list beside it. Double-click the timeline to play from that point.

![Playback: recording timeline, event list and playing recording](docs/images/playback.png)

### Fisheye dewarp

For fisheye cameras (for example XNF-A8014R), right-click the video → **Dewarp** to turn the round
picture into flat views: Dewarp, Panorama, Double Panorama, Quad, Rotate, Hemisphere, 1O + 3R,
1O + 8R and 4R, or back to Original. Drag to aim a view, use the wheel to zoom, double-click to reset.
Every layout, with screenshots from a real camera, is explained in
[docs/fisheye-dewarp.md](docs/fisheye-dewarp.md).

![Fisheye dewarp: Quad layout](docs/images/fisheye/dewarp-quad.jpg)

### Log panels

The Debug Information, Discovery, RTSP and ONVIF Information panels sit under the video, one open
at a time. Each has a search bar (plain text or regex, Prev/Next) and **Save to file**, which writes
the panel's lines to a log file in a folder you choose, so they stay searchable after the panel
trims them.

![Discovery log panel searching for a model name](docs/images/log-search.png)

### Settings

The ⚙️ button in the header opens the settings: the display language (Auto follows the browser, or
pick one of 20 languages), log file rotation and retention, how much each log panel keeps, ONVIF
event popups, the camera certificate helper, and (extension only) opening this window when the
browser starts and the local WebSocket discovery server.

![Settings dialog](docs/images/settings.png)

## Build

The source lives under `src/` (TypeScript) and compiles to two independent,
self-contained outputs under `dist/` — `dist/chrome-extension/` (load this
unpacked) and `dist/nodejs/` (the standalone `@melchi45/wisenet-udp-discovery`
package, published to GitHub Packages — see
[.github/workflows/release.yml](.github/workflows/release.yml) and
[src/nodejs/README.md](src/nodejs/README.md#installing-this-package-in-another-project)).
`dist/` is generated and gitignored; run the build after cloning
and again after pulling any change to `src/`:

```bash
# one-time per machine — @melchi45/rtsp-over-websocket is a private
# GitHub Packages dependency; see docs/environment-gotchas.md
node scripts/setup-github-packages-auth.js <your GitHub PAT>

npm install
npm run build
```

| script | does |
| --- | --- |
| `npm run build` | everything: compiles the TypeScript, builds the web page once and assembles `dist/chrome-extension/` + `dist/nodejs/` |
| `npm run build:extension` | just the chrome-extension compile steps — `background.ts`, `socket.ts`, and the web page's type check and Vite bundle (compile-only, no assembly) |
| `npm run build:node` | just `tsc -p tsconfig.node.json` (compile-only, no assembly) |
| `npm run build:native-host-exe` | after `npm run build`: the native host as one executable with Node.js inside, for the platform it runs on (Windows, Linux) |
| `npm run build:shared-v2` | only the web page: rebuilds `dist/shared-v2-preview/` and copies it into the outputs that already exist |
| `npm run build:shared-v2:dev` | same as `build:shared-v2`, unminified (`vite build --mode development`) for readable browser debugging — sourcemaps are on for both |
| `npm run clean` | removes `dist/` and the `build/` intermediate |
| `npm run start` | assembles just `dist/nodejs/` (`node scripts/build.js node`, skipping the chrome-extension side) then runs its [example HTTP(S)/WebSocket server](src/nodejs/README.md#example-server) on `:8080`/`:8443` |

Each `dist/` output has to be independently self-contained (one gets "Load
unpacked" or zipped, the other gets `npm publish`ed). `src/sunapi/` (the shared
SUNAPI wire-format implementation) is therefore copied into `dist/nodejs/sunapi/`,
and bundled into the extension's native host together with the `ws` package.
See [src/sunapi/README.md](src/sunapi/README.md).

## Two ways to run UDP discovery

This repository contains **two independent consumers** of the same
SUNAPI UDP discovery protocol — the Chrome extension, and a standalone
Node.js package. They don't depend on each other; they both build on a
shared wire-format implementation instead:

```
                  src/sunapi/  (protocol.ts, request.ts, response.ts)
                       "SUNAPI IP Installer" wire format — build a
                       discovery request, parse a device reply.
                       See src/sunapi/README.md.
                              │
             ┌────────────────┴────────────────┐
             ▼                                  ▼
  Chrome extension                     Node.js standalone package
  src/chrome-extension/native-host/     src/nodejs/udpDiscovery.ts
  wisenet-udp-host.ts                   (require it directly, or run
  (spawned by the extension via          src/nodejs/examples/server.ts)
   native messaging)
```

* **Chrome extension** (`src/chrome-extension/` — `manifest.json`,
  `background.ts`, `native-host/`, `icons/` — plus the web page in
  `src/shared-v2/` and `src/common/`, shared with the
  Node.js example server below) — a browser extension you load unpacked;
  discovery runs automatically in the background by default. See "Chrome
  extension" below.
* **`src/nodejs/`** — a plain Node.js library/CLI/example-server with no
  browser involved at all, published independently of the extension
  (see [src/nodejs/README.md](src/nodejs/README.md)). Useful for running
  discovery from a server, a script, or just trying it out without
  installing the extension. See "Node.js standalone discovery" below.

Files (paths below are the `src/` source; see "Build" above for what each
compiles to under `dist/`):

* `src/chrome-extension/manifest.json`: setting for environment for extension app.
* `src/chrome-extension/background.ts`: Manifest V3 service worker. Runs
  automatic discovery directly, with no window at all, unless turned off
  (see below); also opens/focuses window.html on request (toolbar icon,
  right-click menu, or an external message) for manual use.
* `src/common/scripts/socket.ts`: talks to the native host (extension) or
  a WebSocket (Node.js example server) and forwards/displays results — no
  packet parsing happens here anymore (see below). See
  [docs/architecture.md](docs/architecture.md) for how this one file
  serves both consumers.
* `src/chrome-extension/native-host/`: native messaging host that
  performs the UDP broadcast and parses replies (see below).
* `src/sunapi/`: the SUNAPI IP Installer wire-format implementation
  (request building + response parsing), shared by `native-host/` and
  `src/nodejs/` — see [src/sunapi/README.md](src/sunapi/README.md).
* `src/nodejs/`: a standalone Node.js port of the discovery protocol,
  published independently of this extension — see
  [src/nodejs/README.md](src/nodejs/README.md).
* `src/shared-v2/`: the web page (`window.html`, `window.ts`, `modules/`), written from the spec in
  [docs/window-ui/](docs/window-ui/). `npm run build:shared-v2:dev` builds it unminified for debugging.
* `src/component/switch/`: reusable On/Off, Text1/Text2, and N-way switch UI component,
  used for every toggle-looking control in `window.html` (dark mode, HTTP/HTTPS, Live/Playback,
  Playback range, SUNAPI On/Off) — see [docs/switch-component/DESIGN.md](docs/switch-component/DESIGN.md).
* `src/component/disclosure/`: reusable collapsible ("∧∨") panel component built on native
  `<details>`/`<summary>`, used for the Debug Information/Discovery/RTSP log panels in
  `window.html` — see [docs/disclosure-component/DESIGN.md](docs/disclosure-component/DESIGN.md).
* `src/component/calendar/`: reusable month-view calendar UI component (day highlighting, day
  click), used by `src/shared-v2/`'s Playback panel when SUNAPI is On — see
  [docs/calendar-component/DESIGN.md](docs/calendar-component/DESIGN.md).

## MCP server: use the discovered cameras in an AI app

An AI app such as Claude can list the discovered cameras, look one up, search again and ask what changed, read-only.
The app starts the server itself, from a command that you register once. For Claude Code, in PowerShell or bash:

```powershell
claude mcp add wisenet '--' node "<folder>\native-host\wisenet-udp-host.js" --mcp
```

In the extension's window turn on ⚙️ → **Local WebSocket discovery server** → **Enable server**; the MCP server finds it by itself (v1.5.3
[needs the token](docs/mcp-server.md#settings)). Open a new Claude session afterwards.

Or connect to the address that the extension serves while the browser runs (from v1.5.4; the token is required):

```
claude mcp add wisenet --transport http http://127.0.0.1:47711/mcp --header "Authorization: Bearer <token>"
```

Other AI apps, all tools, privacy and troubleshooting: **[docs/mcp-server.md](docs/mcp-server.md)**. What comes next:
[MCP server roadmap](#mcp-server-roadmap-planned).

## Discovery result views: table or star topology

The discovery result panel (`window.html`, both the Chrome extension and the Node.js example
server below) offers two ways to look at what's been found, switched with the **View** dropdown
next to the search box:

* **Table** (default) — the original sortable/searchable list.
* **Star Topology** — a node-link diagram (via `vis.Network`) with devices grouped into hub
  clusters. A second dropdown, **Group by**, picks which column decides the grouping:
  * **IP Address** (default) — one hub per `/24` subnet.
  * **Name** — one hub per model-line prefix (e.g. `PNM-9322VQP` groups under `PNM`).
  * **MAC Address** — one hub per vendor OUI (the MAC's first 3 octets).
  * **Port** / **Protocol** — one hub per exact value.

  ![Star Topology view grouped by IP address](docs/images/star-topology.png)

  These groupings are a client-side convenience, not real network topology — SUNAPI discovery
  replies don't carry any parent/child device relationship, so hub nodes are never linked to each
  other. See [docs/architecture.md](docs/architecture.md#discovery-result-views-table-vs-star-topology)
  for the full design.

  The search box filters the topology view too: typing narrows to whichever hubs currently have a
  matching device and zooms the graph to fit them — try `"192."` (then `"192.168."` to narrow
  further) while grouped by IP Address, or a model-line letter like `"P"` while grouped by Name to
  see every matching group (`PNM`/`PNO`/`PND`/...) at once.

## Camera has a self-signed HTTPS certificate?

If connecting to a camera/NVR over HTTPS fails with `net::ERR_CERT_AUTHORITY_INVALID`, the
simplest fix is opening the camera's URL directly in a browser tab once and accepting the
certificate warning. The Chrome extension also offers an opt-in "Bypass Untrusted Certificate
(Native Host)" checkbox that avoids that manual step by having the native messaging host make the
HTTPS request instead — see [docs/native-https-proxy/PRD.md](docs/native-https-proxy/PRD.md) for
when to use it and [docs/native-https-proxy/DESIGN.md](docs/native-https-proxy/DESIGN.md) for how
it works.
* `src/shared-v2/window.html`: GUI — optional; only needed if you want to
  see discovery results or run discovery manually (see below).

## Debugging: verbose per-device discovery logging

By default, the extension does **not** print each discovered device's full raw object to the
console — at real-network scale this can flood the console with dozens of entries, including
devices from unrelated subnets (UDP discovery's broadcast can draw replies from a broader part of
the network than just your own — see `src/chrome-extension/native-host/wisenet-udp-host.ts`'s own
note on this). It's opt-in via a `chrome.storage.local` flag rather than a UI checkbox, since
automatic-mode discovery runs in `background.js` (a service worker with no UI at all) as well as
`window.html`.

To turn it on, open DevTools on **either** `window.html` or the extension's service worker
(`chrome://extensions` → this extension's card → **service worker** link) and run:

```js
chrome.storage.local.set({ verboseDiscoveryLogging: true })
```

The setting is shared extension-wide (`chrome.storage.local`), so it takes effect in both contexts
regardless of which one you ran the command in, and persists across reloads until turned back off:

```js
chrome.storage.local.set({ verboseDiscoveryLogging: false })
```

## Chrome extension: Manifest V3 architecture (UDP via native messaging)

`chrome.sockets.udp` was a Chrome Apps API and is not available to
Manifest V3 extensions. A Manifest V3 service worker also can't parse
SUNAPI's binary reply format itself (no DOM, and no reason to duplicate
that logic browser-side either), so both the UDP transport *and* the
packet parsing are delegated to a native messaging host, which hands the
extension an already-parsed device object:

```
src/chrome-extension/native-host/wisenet-udp-host.ts (Node.js)
  ├─ broadcasts the discovery request to 255.255.255.255:7701 (src/sunapi/request.ts)
  ├─ parses every reply on :7711 (src/sunapi/response.ts)
  └─ relays each parsed device object to the extension over native messaging
       │
       ▼
src/common/scripts/socket.ts — forwards to every ID in
src/common/scripts/player-extension-ids.json, and, if window.html is
open, displays it in the table
```

#### Forwarding results to other "player" extensions

`socket.ts` also forwards each discovered device (and a `{launch: true}`
ping on `start()`) to a configurable list of other extension IDs — e.g. a
separate camera-player extension that wants to react to discoveries from
this one, without polling. That list lives in
[`src/common/scripts/player-extension-ids.json`](src/common/scripts/player-extension-ids.json):

```json
{
	"player_extension_ids": [
		"knldjmfmopnpolahpmmgbagdohdnhkik",
		"cgjnljkgkhlalpippgcamfefhfbkbnid",
		"aleblbammdopgjlaainhggebjfgfkpdf"
	]
}
```

Add, remove, or edit IDs there and rebuild (`npm run build` or `npm run
build:extension`) — `socket.ts` itself declares
`playerExtensionIds: __PLAYER_EXTENSION_IDS__` (a placeholder token, not
a real identifier); `scripts/substitute-player-extension-ids.js` reads
this JSON file and substitutes the real array into the compiled
`socket.js` as part of the build, the same template-substitution idiom
the native-host install scripts use for `@HOST_PATH@`/`@EXTENSION_ID@`.
This forwarding is optional and best-effort — `chrome.runtime.sendMessage`
to an ID that isn't installed is caught and ignored (see `socket.ts`'s
`start()`/`onDevice()`), so an empty or partly-stale list is harmless.

### Automatic vs. manual discovery

Discovery can run two ways, controlled by the **"Run discovery
automatically"** checkbox in `window.html` (persisted to
`chrome.storage.local` as `autoDiscoveryEnabled`, on by default):

* **Automatic (default).** `background.js` calls `socket.start()` directly
  in the service worker as soon as the browser starts — no window is ever
  created for this. A native-messaging port counts as active work for the
  service-worker lifecycle, so it isn't torn down by Chrome's normal idle
  timeout while connected. Opening `window.html` while this is on just
  shows results as they arrive; its own Start/Stop buttons stay disabled
  since there's nothing for them to do.
* **Manual (checkbox off).** Open the window from the toolbar icon and
  click **Start Discovery** yourself, same as the original behavior.

#### Showing/hiding window.html

`window.html` is just a normal window, independent of which discovery
mode is active:

* **Show it**: click the toolbar icon, or right-click it →
  **"Open Wisenet IP Installer window"** — both do the same thing
  (`openAppWindow()` in `background.js`), and either one focuses the
  existing window instead of opening a second one if it's already open.
  This works the same way in automatic and manual mode; there's no mode
  where the icon click is suppressed.
* **Hide it**: just close the window normally. In automatic mode this has
  no effect on discovery — it keeps running in the service worker either
  way, since it was never tied to the window in the first place. In
  manual mode, closing the window also ends that discovery session (same
  as clicking **Stop Discovery**), since manual mode's `socket` instance
  lives in `window.html` itself.

### Setup

1. Build first: `npm install && npm run build` (see "Build" above) —
   produces `dist/chrome-extension/`.
2. Load the extension from `chrome://extensions` (Developer mode → Load
   unpacked → **`dist/chrome-extension`**, not the repository root) and
   copy its **extension ID** (shown on the extension's card).
3. Register the native host with that extension ID:
   * Windows: `powershell -ExecutionPolicy Bypass -File dist/chrome-extension/native-host/install-host.ps1 <extension-id>`
   * macOS/Linux: `./dist/chrome-extension/native-host/install-host.sh <extension-id>`

   This generates the host manifest (from
   [src/chrome-extension/native-host/com.wisenet.ipinstaller.json.template](src/chrome-extension/native-host/com.wisenet.ipinstaller.json.template))
   at a stable location *outside* `dist/` — `%LOCALAPPDATA%\WisenetIPInstaller\native-host\`
   on Windows, `~/.config/google-chrome/NativeMessagingHosts/` on
   macOS/Linux — and registers it with the browser. **That generated file
   is machine-specific (your local path + extension ID) and is never
   committed; everyone who sets this extension up generates their own.**
   Deliberately kept outside `dist/`, so unlike the executable it points
   at, it survives `npm run clean` / `npm run build` — no need to re-run
   the install script after every rebuild, only if the extension ID
   changes or you move/re-clone the repo. See
   [src/chrome-extension/native-host/README.md](src/chrome-extension/native-host/README.md)
   for what it contains, how to redo it by hand if you'd rather not run
   the script, and the full native-messaging protocol.
4. Restart Chrome (native messaging host registrations are only read at
   browser startup). Discovery then starts automatically — open the
   toolbar icon's right-click menu → **"Open Wisenet IP Installer
   window"** any time to see results, or to turn automatic mode off if
   you'd rather drive discovery manually with the **Start Discovery**
   button.

The native host requires [Node.js](https://nodejs.org/) 22 or later available in `PATH`.

**After changing anything under `src/`**, re-run `npm run build` and
reload the extension (`chrome://extensions` → the reload icon on this
extension's card) to pick up the change — `dist/chrome-extension` is a
generated snapshot, not something Chrome watches for edits.

## Node.js standalone discovery

`src/nodejs/` (ships built as `dist/nodejs/`) is a separate way to run the
same discovery protocol with no browser or extension involved at all — a
library (`UDPDiscovery`), a CLI (`node index.js`), and an example
HTTP(S)/WebSocket server serving the same shared discovery UI the Chrome
extension uses (see [docs/architecture.md](docs/architecture.md)). See
[src/nodejs/README.md](src/nodejs/README.md) for the full API, but the
quick path:

```bash
npm install && npm run build   # from the repository root — see "Build" above
cd dist/nodejs
npm install                    # pulls in the ws devDependency the example server needs
npm run example:server
# then open http://localhost:8080/ and click "Start Discovery"
```

![Node.js example server discovery UI](docs/images/example-server.png)

Same `window.html`/`window.ts` UI as the Chrome extension above, served over
HTTP(S) + WebSocket instead of `chrome.runtime`/`chrome.storage` — see
[docs/architecture.md](docs/architecture.md) for how `socket.ts`'s
`IS_EXTENSION` check picks the right transport for each.

`dist/nodejs/` is self-contained (its own `package.json`, its own copy of
`sunapi/`) — it's the thing that actually gets `npm publish`ed, and the
one to point other projects' `package.json` at (e.g. via a `file:` or
`git` dependency) if you want to consume this as a library.

**Changing the port(s)** — `HTTP_PORT`/`HTTPS_PORT` (`:8080`/`:8443` by
default) aren't hardcoded; set them either as real env vars
(`HTTP_PORT=3000 npm run example:server`) or via a `.env` file:

```bash
cd dist/nodejs
cp .env.example .env   # the build copies .env.example here for you
# edit .env, e.g. uncomment/set HTTP_PORT=3000 and HTTPS_PORT=3443
npm run example:server
```

`.env` must live in the directory you *run the server from* — `dist/nodejs/`
for the `cd dist/nodejs && npm run example:server` flow above, since that's
`process.cwd()` at that point. It's gitignored and lives inside `dist/`, so
`npm run clean`/a rebuild wipes it — that's expected (`dist/` is pure build
output); keep your `.env` outside `dist/`, or just re-`cp` it after a clean.
Real env vars always win over `.env`'s values. See
[src/nodejs/README.md](src/nodejs/README.md#example-server) for details.

**If you're on WSL (Windows Subsystem for Linux), run this on Windows
directly, not inside WSL bash.** WSL2's virtual/NAT network doesn't sit
on the same broadcast domain as your physical LAN, so the UDP broadcast
either doesn't reach real devices or their replies don't route back —
`dgram` reports success (no bind/send error) either way, it just finds
nothing (`{"devices":[]}`). This is exactly why the Chrome extension's
native host has to be registered as a Windows process too (see the
Chrome extension section above) — same underlying constraint.

### Using the published npm package (GitHub Packages)

Every release also publishes `dist/nodejs/` as
[`@melchi45/wisenet-udp-discovery`](https://github.com/melchi45/wisenet-camera-discovery/pkgs/npm/wisenet-udp-discovery)
to GitHub Packages (`.github/workflows/release.yml`). It's listed under **Packages** in the
repository's right-hand sidebar. Its versions follow the release tags (`v1.3.4` → `1.3.4`, dist-tag
`latest`). A manual run of the Release workflow publishes `<version>-beta.<sha>` under the `beta`
dist-tag. Use it when you want discovery inside your own Node.js program or server, without the
browser extension.

**1. Get a token.** The GitHub Packages npm registry needs authentication even to install. Create a
[personal access token (classic)](https://github.com/settings/tokens) with the **`read:packages`**
scope. If the package page returns 404 for your account, ask the repository owner for read access to
the package.

**2. Point the `@melchi45` scope at GitHub Packages.** In your project, add an `.npmrc` and keep the
token itself in an environment variable. Don't commit it:

```ini
# .npmrc (in your project)
@melchi45:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GH_PACKAGES_TOKEN}
```

```powershell
$env:GH_PACKAGES_TOKEN = '<your token>'   # PowerShell; bash: export GH_PACKAGES_TOKEN=<your token>
```

**3. Install it.**

```bash
npm install @melchi45/wisenet-udp-discovery          # latest release
npm install @melchi45/wisenet-udp-discovery@1.3.4    # a specific release
npm install @melchi45/wisenet-udp-discovery@beta     # newest manual beta build
```

**4. Use it as a library.** TypeScript types are included. Up to 1.3.5 the package root started a
discovery run as soon as it was `require()`d; with those versions import
`@melchi45/wisenet-udp-discovery/udpDiscovery` instead, which still works.

```javascript
const { UDPDiscovery } = require('@melchi45/wisenet-udp-discovery');

const discovery = new UDPDiscovery({ timeout: 5000 }); // stops by itself after 5 s

discovery.on('device', (cam) => {
  // one event per device, de-duplicated by MAC
  console.log(cam.chDeviceNameNew || cam.chDeviceName, cam.chIP, cam.chMac, cam.url, cam.rtspUrl);
});
discovery.on('done', () => console.log('discovery finished'));
discovery.on('error', (err) => console.error(err)); // e.g. EACCES binding UDP port 7711

discovery.start();
```

Options: `sendPort` (`7701`), `receivePort` (`7711`), `broadcastAddr` (`255.255.255.255`),
`timeout` (`5000` ms). Events: `listening`, `sent`, `device`, `parseError`, `done`, `error`.
The device fields (`chIP`, `chMac`, `nHttpPort`, `nHttpsPort`, `url`, `rtspUrl`, `modelType`, …)
are listed in [src/nodejs/README.md](src/nodejs/README.md#camera-object-fields). From an ES module,
`import pkg from '@melchi45/wisenet-udp-discovery/udpDiscovery.js'` and use
`pkg.UDPDiscovery`.

**5. Or run what ships in it.** The package also contains a command (from 1.4.0) and the example
server with the full discovery UI:

```bash
# one 5-second discovery round; results on stdout, messages on stderr
npx wisenet-discover                 # table
npx wisenet-discover --json          # or --csv
npx wisenet-discover --help          # timeout, broadcast address, ports

# the example server (http://localhost:8080/, https://localhost:8443/); it needs ws
npm install ws
node node_modules/@melchi45/wisenet-udp-discovery/examples/server.js
```

The WSL note above applies here too: run it on the Windows side, on the cameras' LAN.

### note

Now, you can't send broadcast message on chrome app. Because chrome.socket api hasn't setsockopt function.

- https://code.google.com/p/chromium/issues/detail?id=125586
- http://civic.xrea.jp/2013/04/09/chrome-app-udp-broadcast/

This UI include datatable ui from
https://cloudtables.com/

If you want to use this UI, you have to follow license policy from CloudTables.
