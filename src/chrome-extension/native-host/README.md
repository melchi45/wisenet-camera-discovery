# Wisenet UDP Native Messaging Host

Manifest V3 extensions cannot use `chrome.sockets.udp` (it was a Chrome
Apps API and Chrome Apps have been discontinued). This directory contains
a small [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
host that performs the Wisenet device-discovery UDP broadcast on behalf of
the extension:

- broadcasts the discovery payload to `255.255.255.255:7701`
- listens for device replies on UDP port `7711`
- parses each reply and relays it to the extension as a plain device object

The reply parsing uses [`../../sunapi/response.ts`](../../sunapi/response.ts)'s
`UdpResponse.parse().toLegacyDeviceObject()` — the same parser
[`../../nodejs/udpDiscovery.ts`](../../nodejs/udpDiscovery.ts) uses for its own
standalone Node.js discovery (`src/sunapi/` is a directory shared by both of
them; see [`../../sunapi/README.md`](../../sunapi/README.md) for why it isn't
inside either one). The extension (`scripts/socket.ts`) used to parse the
raw 334-byte SUNAPI struct itself; it now just receives the already-parsed
object, so there's a single implementation of the wire format instead of
two that could drift apart.

The discovery **request** is likewise built with
[`../../sunapi/request.ts`](../../sunapi/request.ts)'s `UdpRequest` (§3.4.1,
`nMode = DEF_REQ_SCAN_EXT`) rather than a hardcoded packet — see
`wisenet-udp-host.js`'s `buildDiscoveryPacket()` comment for a documented
tradeoff worth knowing about: this spec opcode has previously been
observed to draw replies from a broader, less targeted part of the
network than the legacy opcode it replaced. If discovery results ever
look wrong (devices that shouldn't be there), that's the first thing to
suspect — see that comment for how to revert.

## Requirements

- [Node.js](https://nodejs.org/) 22 or later available in `PATH`, **or** the host as one executable:
  `wisenet-udp-host.exe` in a release's `-windows.zip`, or your own from `npm run build:native-host-exe`
  (run after every `npm run build`, which deletes it). It has the Node.js of the build inside, so its
  security fixes arrive with a new release, not with an update of Node.js on the PC. It is not code-signed.
  `install-host` registers the executable when it is in this directory, and the Node.js launcher otherwise.

## Install

0. From the repository root: `npm install && npm run build` — this
   compiles `wisenet-udp-host.ts` and assembles `dist/chrome-extension/`,
   including a copy of this directory at `dist/chrome-extension/native-host/`.
   Everything below happens **inside `dist/chrome-extension/native-host/`**,
   not this source directory.
1. Load the extension (`chrome://extensions` → Developer mode → *Load
   unpacked* → `dist/chrome-extension`).
2. Register the host for the current user (run from
   `dist/chrome-extension/native-host/`, or use the full path):

   **Windows**

   Double-click `install-host.cmd`, or:

   ```bat
   powershell -ExecutionPolicy Bypass -File install-host.ps1
   ```

   **macOS / Linux**

   ```sh
   ./install-host.sh
   ```

   All three take an extension ID as an optional argument. Without it they use
   `ihcdpceodailngfjicepeliafblopphg`, the ID that the `key` in `manifest.json` gives this
   extension on every PC. Only a build with another `key` needs its own.

3. **Fully quit and restart the browser** (not just close one window/tab —
   native messaging host registrations are only read at browser startup),
   open the extension window, and click **Start Discovery**.

`install-host.ps1`/`install-host.sh` write **one** host manifest — to
`%LOCALAPPDATA%\WisenetIPInstaller\native-host\com.wisenet.ipinstaller.json`
(Windows) or Chrome's per-user `NativeMessagingHosts` directory
(macOS/Linux) — deliberately **not** next to this script: when run from
`dist/chrome-extension/native-host/` (the built copy, not this checked-in
source), that directory gets wiped and recreated by every `npm run build`,
which would silently delete the manifest and leave the registry pointing
at a file that no longer exists.

They then register that **same** manifest with **both** Chrome and
Microsoft Edge (`HKCU\Software\Google\Chrome\NativeMessagingHosts` +
`HKCU\Software\Microsoft\Edge\NativeMessagingHosts` on Windows;
`.../Google/Chrome/...` + `.../Microsoft Edge/...` on macOS;
`~/.config/google-chrome/...` + `~/.config/microsoft-edge/...` on Linux) —
this extension targets both browsers (see the repo's top-level README
title), and each reads its *own* native-messaging registration
independently. Registering only one and testing in the other produces
`Access to the specified native messaging host is forbidden` (or "not
found") even though the manifest itself is correct and up to date — if you
hit that, re-run the install script and make sure you fully restarted the
browser you're actually testing in afterward.

**`dist/` is generated and gitignored** — `npm run clean` (or a fresh
clone) removes it entirely, including `wisenet-udp-host.js`/`.bat` (the
actual host process the manifest's `path` points at). Re-run
`npm run build` before starting discovery again after that; the
registration itself (the manifest + registry entry, both outside `dist/`)
survives a rebuild and only needs re-running the install script again if
the extension ID changes or you move/re-clone the repo to a new path.

## Uninstall

Run from `dist/chrome-extension/native-host/` (or the release's `native-host/` folder):

```bat
powershell -ExecutionPolicy Bypass -File uninstall-host.ps1
```

```sh
./uninstall-host.sh
```

They undo exactly what the install scripts wrote, for both Chrome and Edge, and nothing else:
on Windows the two `HKCU\Software\...\NativeMessagingHosts\com.wisenet.ipinstaller` keys and
`%LOCALAPPDATA%\WisenetIPInstaller\native-host\com.wisenet.ipinstaller.json` (plus those two
directories when left empty); on macOS/Linux the `com.wisenet.ipinstaller.json` in each browser's
`NativeMessagingHosts` directory. No extension ID is needed. Anything already gone is reported as
`Not found` and skipped. Fully restart the browser afterwards.

## MCP server for AI apps

Started with `--mcp`, the same program is a [Model Context Protocol](https://modelcontextprotocol.io/) server on
stdin/stdout, so an AI app can ask which cameras are on the network. It only reads; it cannot change a camera.

Tools, changes of the cameras, setup for Claude Code, privacy and troubleshooting: **[docs/mcp-server.md](https://github.com/melchi45/wisenet-camera-discovery/blob/main/docs/mcp-server.md)**.

**Setup:** in the extension's window, ⚙️ → **Local WebSocket discovery server** → **Enable server**, then **Copy** beside
**MCP settings for AI apps**, and paste it into the AI app's MCP settings. (From v1.5.4. With an older host the button
stays off: run this version's `install-host`.) It contains the token only when
the host could not write the file below; paste it nowhere else then.

By hand, with the full path of your own folder. Many apps use this form; the file and the place differ per app:

```json
{
  "mcpServers": {
    "wisenet": {
      "command": "C:\\WisenetIPInstaller\\native-host\\wisenet-udp-host.exe",
      "args": ["--mcp"]
    }
  }
}
```

Without the `.exe` (the zip without `-windows`, macOS, Linux): `"command": "node"`, `"args": ["<full path>/wisenet-udp-host.js", "--mcp"]`.

The server finds the token by itself from v1.5.4, in `WisenetIPInstaller/local-server.json` in your own data folder; the host writes it
while **Enable server** is on. With v1.5.3 add `"env": { "WISENET_DISCOVERY_TOKEN": "the token from Settings" }`. Without
**Enable server** the MCP server and the browser take answers from each other, so either list can miss devices. After moving the folder or
updating to a new one, change the path in the AI app too.

The host that the browser runs also serves MCP over HTTP, at `http://127.0.0.1:47711/mcp` with the token (from v1.5.4). **Copy** beside
**MCP address for AI apps** gives the settings.

## Files

| file | purpose |
| --- | --- |
| `com.wisenet.ipinstaller.json.template` | Checked into git. The manifest shape with `@HOST_PATH@` / `@EXTENSION_ID@` placeholders — copy and fill this in, don't edit a generated file by hand. |
| `com.wisenet.ipinstaller.json` | Generated by the install scripts from the template above — but written to a stable location *outside* this directory (see the Install section above), not here, so there's nothing generated in this directory to gitignore. It bakes in an absolute path and your local extension ID, both specific to your machine/checkout, so it can't be shared or committed. |
| `wisenet-udp-host.js` / `wisenet-udp-host.bat` | The actual native messaging host process, one file with `src/sunapi/` and the `ws` package bundled in, so it needs nothing but Node.js (the `.bat` just launches the `.js` with `node` on Windows). |
| `wisenet-udp-host.exe` (Linux: `wisenet-udp-host`), `NODE-LICENSE.txt` | Only with `npm run build:native-host-exe` or the `-windows.zip`: the same host with Node.js inside, and Node.js' license. |
| `install-host.cmd` / `uninstall-host.cmd` | Windows: run the `.ps1` of the same name with a double-click and keep the window open. |
| `install-host.ps1` / `install-host.sh` | Register the host for Chrome and Edge (see Install). |
| `uninstall-host.ps1` / `uninstall-host.sh` | Remove that registration (see Uninstall). |

If the installed manifest ever goes missing or looks wrong, just re-run `install-host.ps1` / `install-host.sh` — it's regenerated from the template every time, so there's nothing to lose.

## Manual setup (without the install scripts)

The install scripts above are just a shortcut for filling in the template
and registering it with the browser. If you'd rather do it by hand (or
need to debug why the scripts aren't producing what you expect), the
steps are:

1. Copy `com.wisenet.ipinstaller.json.template` to a new file named
   `com.wisenet.ipinstaller.json` (in this directory, or anywhere else —
   the browser only cares about the path in the next step, not where the
   file physically lives).
2. Edit the copy and replace both placeholders:
   - `@HOST_PATH@` → the **absolute path** to `wisenet-udp-host.bat`
     (Windows) or `wisenet-udp-host.js` (macOS/Linux). On Windows, JSON
     needs backslashes escaped: `"C:\\path\\to\\native-host\\wisenet-udp-host.bat"`.
   - `@EXTENSION_ID@` → the extension's ID from `chrome://extensions`
     (Developer mode must be on to see it). To let more than one
     extension use this host, turn `allowed_origins` into multiple
     entries:
     ```json
     "allowed_origins": [
       "chrome-extension://<first-extension-id>/",
       "chrome-extension://<second-extension-id>/"
     ]
     ```
3. Tell the browser where that file is:
   - **Windows**: create/set the registry value
     `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.wisenet.ipinstaller`
     (default value) to the **absolute path of the JSON file** from step 1
     — not the extension, the manifest file itself. For Edge, use
     `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.wisenet.ipinstaller`
     instead.
   - **macOS/Linux**: place the JSON file at
     `~/.config/google-chrome/NativeMessagingHosts/com.wisenet.ipinstaller.json`
     (or the Edge/macOS paths listed above) — for these, the *filename*
     itself (not a registry value) is what the browser looks up, so it
     must be named exactly `com.wisenet.ipinstaller.json`.
4. Restart the browser (native messaging host registrations are only read
   at browser startup) and click **Start Discovery**.

Whichever way you set it up, `com.wisenet.ipinstaller.json` itself must
never be committed — see the **Files** section above (and prefer a
location outside this repo entirely, like the install scripts use, so an
`npm run build`/`npm run clean` can never delete it out from under the
registration).

## Protocol

Extension → host:

| message | effect |
| --- | --- |
| `{ "command": "start", "receivePort": 7711, "sendPort": 7701, "broadcastAddress": "255.255.255.255" }` | bind + broadcast (the discovery request payload is built in by the host itself, not sent by the extension) |
| `{ "command": "broadcast" }` | re-send the discovery payload |
| `{ "command": "stop" }` | close the socket |
| `{ "command": "httpRequest", "requestId", "method", "url", "headers", "body", "username", "password", "responseType" }` | performs a SUNAPI HTTP(S) request on the extension's behalf, bypassing browser TLS certificate validation (`rejectUnauthorized: false`), including the Digest-auth challenge/response round if the device asks for one. Used by `src/common/scripts/nativeSunapiClient.ts` for cameras/NVRs with a self-signed certificate — restricted to private/loopback/link-local IP-literal targets only. `"responseType": "base64"` is for pictures. Full spec: [`../../../docs/native-https-proxy/SRS.md`](../../../docs/native-https-proxy/SRS.md). |
| `{ "command": "tcpProbe", "requestId", "host", "ports" }` | connects to up to 8 TCP ports of one private/loopback/link-local IP address and closes at once; 3 s per connection |
| `{ "command": "accountEncrypt", "requestId", "mac", "username", "password" }` / `{ "command": "accountDecrypt", "requestId", "mac", "data" }` | encrypts or decrypts the account of one device, with the key file `WisenetIPInstaller/account-key` in the user's own data folder (`%LOCALAPPDATA%`, `~/Library/Application Support` or `~/.local/share`). Uninstalling the host leaves that file. Full spec: [`../../../docs/saved-accounts/SRS.md`](../../../docs/saved-accounts/SRS.md). |
| `{ "command": "wsOpen", "connectionId", "url" }` | opens a `ws://`/`wss://` connection to the RTSP-over-WebSocket streaming server on the extension's behalf, also bypassing browser TLS validation — the video-streaming counterpart to `httpRequest`. Same IP-literal restriction. Used by `src/common/scripts/nativeWebSocketTransport.ts`. |
| `{ "command": "onvifProfiles", "requestId", "url", "username", "password" }` | reads the streams of an ONVIF camera, see [docs/onvif-live/](../../../docs/onvif-live/DESIGN.md) |
| `{ "command": "rtspOpen", "connectionId", "url", "username", "password" }` | as `wsOpen`, for a plain `rtsp://` address |
| `{ "command": "wsSend", "connectionId", "data" }` | sends one binary frame (base64) on an already-open connection |
| `{ "command": "wsClose", "connectionId" }` | closes the connection |
| `{ "command": "discoveryServerStart", "port": 47711, "allowedOrigins": [...], "token": "..." }` | starts (or restarts) the opt-in local WebSocket discovery server on `ws://127.0.0.1:<port>/discover`. Browser clients need an allowed `Origin`; clients without one need `?token=`. Full spec: [`../../../docs/local-ws-discovery-server/SRS.md`](../../../docs/local-ws-discovery-server/SRS.md). |
| `{ "command": "deviceChecksSave", "requestId", "checks" }` / `{ "command": "deviceChecksClear", "requestId" }` | keeps or deletes the results of "Check devices" for AI apps; answered with `deviceChecksDone` or `deviceChecksError` |
| `{ "command": "deviceSnapshotSave", "requestId", "snapshot" }` / `{ "command": "deviceSnapshotsClear", "requestId" }` | keeps one picture of a device, or deletes all, for AI apps; same answers as above |
| `{ "command": "onvifStart" }` / `{ "command": "onvifStop" }` | also searches for cameras of any vendor over ONVIF, once a minute; each answer is `{ "type": "onvifDevice", "device": { name, model, ip, url } }` |
| `{ "command": "changeWatchStart" }` / `{ "command": "changeWatchStop" }` | searches once a minute and tells changed devices, for the extension's desktop notifications |
| `{ "command": "outageWatchStart" }` / `{ "command": "outageWatchStop" }` | the same search, and keeps when devices stopped and began to answer in `outages.json` in the data folder |
| `{ "command": "outagesRead", "requestId" }` / `{ "command": "outagesClear", "requestId" }` | `{ "type": "outages", "requestId", "log" }`: that history, or an empty one after it was deleted |
| `{ "command": "eventWatchSet", "cameras": [{ "mac", "url", "account" }] }` | asks these cameras for their events every 3 seconds, see [docs/event-alerts/](../../../docs/event-alerts/DESIGN.md) |
| `{ "command": "timeLapseSet", "cameras": [{ "mac", "url", "account", "channel" }], "folder", "seconds", "from", "to" }` | takes pictures of these cameras at set intervals, see [docs/time-lapse/](../../../docs/time-lapse/DESIGN.md) |
| `{ "command": "webhookSend", "url", "message", "isTest" }`, `{ "command": "webhookStop" }` | POSTs the message as JSON to this address and answers `{ "type": "webhookResult", "code" }`, `""` when it arrived; stop drops what waits |
| `{ "command": "timeLapseList", "requestId", "folder" }` | lists the pictures in the folder, answered by `recordingDone` with `url` and `lapses` |
| `{ "command": "agentCheck" }` | `agentFound`: is the program of NN_Analysis installed, and in which folder it belongs |
| `{ "command": "agentStart" }`, `{ "command": "agentSend", "data": "<one line>" }`, `{ "command": "agentStop" }` | starts that program and passes lines of the Model Context Protocol on, see [docs/ai-requests/](../../../docs/ai-requests/DESIGN.md). The place of the program is fixed: no message can name another |
| `{ "command": "discoveryServerStop" }` | stops it and closes every client |

Host → extension:

| message | meaning |
| --- | --- |
| `{ "type": "started", "receivePort": 7711 }` | socket bound, broadcast sent |
| `{ "type": "device", "device": {...} }` | a parsed camera/NVR reply — same shape as `UdpResponse.prototype.toLegacyDeviceObject()` (`../../sunapi/response.ts`): `chMac`, `chIP`, `chDeviceName`, `DDNSURL`, `nHttpPort`, `url`, `rtspUrl`, etc. Replies that aren't a scan response (RSA key exchange, password-apply, ...) are parsed and dropped, not relayed. |
| `{ "type": "error", "message": "..." }` | something failed (e.g. port in use) |
| `{ "type": "httpResponse", "requestId", "status", "statusText", "headers", "body" }` | the `httpRequest` command's final response (after any Digest retry); a base64 body also has `"bodyEncoding": "base64"` |
| `{ "type": "httpResponsePart", "requestId", "data" }` | the first parts of a large base64 body, before its `httpResponse` |
| `{ "type": "tcpProbeResult", "requestId", "ports": [{ "port", "state", "ms" }] }` | `state` is `open`, `closed` (refused) or `noAnswer`; `ms` (open only) is the middle of three connection times |
| `{ "type": "tcpProbeError", "requestId", "message" }` | the `tcpProbe` command was rejected |
| `{ "type": "accountEncrypted", "requestId", "data" }` / `{ "type": "accountDecrypted", "requestId", "username", "password" }` / `{ "type": "accountError", "requestId", "message" }` | the answers to the two account commands |
| `{ "type": "httpError", "requestId", "message" }` | the `httpRequest` command failed (rejected non-private-IP target, connection error, etc.) |
| `{ "type": "wsOpen", "connectionId" }` | the streaming connection is open |
| `{ "type": "wsMessage", "connectionId", "data" }` | one binary frame (base64) from the streaming connection |
| `{ "type": "wsError", "connectionId", "message" }` | the streaming connection failed |
| `{ "type": "wsClose", "connectionId", "code", "reason" }` | the streaming connection closed |
| `{ "type": "discoveryServerStarted", "port", "mcp" }` | the discovery server is listening (actual port); `mcp` is the `command` and `args` that start this program as an MCP server, and the `path` of MCP over HTTP |
| `{ "type": "deviceChange", "change" }` | one change, as in the MCP tool `list_changes` |
| `{ "type": "discoveryServerStopped" }` | stopped on request |
| `{ "type": "discoveryServerError", "code", "message" }` | could not listen, e.g. `code: "EADDRINUSE"` when another browser's host already has the port |

## Test without a device

With the host running (extension connected), `sender.py` in the repository
root can simulate a camera reply on the loopback interface.
