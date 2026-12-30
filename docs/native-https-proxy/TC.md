# TC — Native-Host HTTPS Proxy for Untrusted Camera Certificates

| | |
|---|---|
| Title | Native-Host HTTPS Proxy for Untrusted Camera Certificates — Test Cases (TC) |
| Abstract | Manual test procedures (real Windows/LAN device required) covering the SUNAPI REST proxy, Digest auth, the IP-literal allowlist, and the `wss://` streaming relay. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | v1.0.2 |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-08-26 | Youngho Kim | Initial TC for the native-host HTTPS proxy feature. |
| 1.1 | 2026-08-28 | Youngho Kim | Added Title/Abstract/Author/Milestone/History metadata. |
| 1.2 | 2026-12-14 | Youngho Kim | Added TC-15 (`wsOpen` Digest credentials + `wsSend` text frames, automated by `tests/unit/native-host-ws-digest.test.js`). |
| 1.3 | 2026-12-30 | Youngho Kim | Added TC-16 to TC-18 (NFR-6, NFR-7); TC-12 and TC-14 follow the shared processes. |

These are **manual** test procedures, not automated tests. This repository's sandbox runs under
WSL2, which cannot reach real LAN broadcast/HTTPS devices (see `CLAUDE.md`'s "WSL2 can't reach real
UDP-broadcast devices" gotcha — the same networking limitation applies here) — so every case below
must be run from a real Windows Chrome session against an actual camera/NVR, with the native host
installed (`src/chrome-extension/native-host/README.md`).

| ID | Title | Preconditions | Steps | Expected result |
|---|---|---|---|---|
| TC-1 | Checkbox hidden outside the extension | Load `dist/nodejs/examples/public/` via `npm run start` in a browser | Open the served page | `native_tls_proxy_field` (the "Bypass Untrusted Certificate" row) is not visible — `IS_EXTENSION` is false there (FR-2). |
| TC-2 | Checkbox unchecked → unchanged default behavior | Extension loaded unpacked, native host installed, a camera reachable over plain HTTP (or a trusted-cert HTTPS device) | Fill in device fields, leave the new checkbox unchecked, check "Use SUNAPI" | Behaves exactly as before this feature: `SunapiManager.init()` runs via the browser XHR client; no native `httpRequest` messages are sent (verify via the native host process, e.g. temporary logging, or by disconnecting network to the device — the browser's own network tab shows the direct HTTPS/HTTP request, not a native-host round trip). |
| TC-3 | Self-signed HTTPS camera, checkbox checked, happy path | A camera/NVR with a self-signed HTTPS certificate on the LAN; confirmed to fail with `ERR_CERT_AUTHORITY_INVALID` when checkbox is off | Enter the device's HTTPS URL/credentials, check "Bypass Untrusted Certificate (Native Host)", check "Use SUNAPI" | The checkbox stays checked (no `.catch()` popup), the video source/profile panels populate, `Play` becomes usable — matching a normal successful SUNAPI session against a trusted device. |
| TC-4 | Digest auth success | Same device as TC-3, valid credentials | Run TC-3 | The native host's Digest challenge/response round completes transparently — the extension only ever sees one final `httpResponse`, not an intermediate 401 (FR-5). |
| TC-5 | Digest auth failure (wrong password) | Same device as TC-3, deliberately wrong password | Run TC-3 with a bad password | `initSunapiManager()`'s `.catch()` fires with a `SunapiError`-shaped popup (`Error Code:`/`Error:`), same as a normal auth failure against a trusted device — not a native-host crash or an unhandled rejection. |
| TC-6 | Non-private-IP URL rejected | Any device entry, checkbox checked | Set the device hostname to a public IP or a DNS name instead of a LAN IP literal, attempt to connect | The native host refuses the request (`httpError`, "refusing to proxy to..."); no HTTPS request is attempted to that host (NFR-2). Confirms the IP-literal allowlist, not just that public hosts happen to be unreachable. |
| TC-7 | Native host not installed | Extension loaded, native host **not** registered (or `com.wisenet.ipinstaller.json` removed) | Check the new checkbox, attempt to connect | `chrome.runtime.connectNative()` fails; the resulting rejection surfaces through the same `.catch()` path as TC-5 (a readable error, not a silent hang or an uncaught exception). |
| TC-8 | Switching devices closes the previous native port | Two devices, both requiring the native proxy | Connect to device A with the checkbox checked, then select device B and connect again with the checkbox checked | No stale connection/leaked port from device A's `NativeSunapiClient` — verify via the native host process list, or that device B's requests aren't answered using device A's stale in-flight state (NFR-5; `window.ts` closes and replaces `nativeSunapiClient` on each `initSunapiManager()` run). |
| TC-9 | `npm run build` still produces both targets | Clean checkout | `npm run build` | Succeeds for both `dist/chrome-extension/` and `dist/nodejs/`; the nodejs target's `window.html` contains the checkbox markup but it stays hidden per TC-1 (one shared `window.html`/`window.ts` build, per `../architecture.md`). |
| TC-10 | Streaming succeeds over `wss://` with the checkbox on | Same device as TC-3, an H.264/H.265 channel (not MJPEG — canvas rendering has its own unrelated codec-driven behavior, see `MEMORY.md`) | Run TC-3, then press Play | Video actually renders — confirms `wsOpen`/`wsMessage` round trips are happening (F12 console: `[nativeWebSocketTransport] opening ...` and no `net::ERR_CERT_AUTHORITY_INVALID` on a `wss://` entry in the Network tab's WS filter). |
| TC-11 | Streaming checkbox off → unchanged default `wss://` behavior | Same device as TC-3 | Uncheck the bypass checkbox, attempt Play | Behaves exactly as before this feature: a plain browser `WebSocket` is opened directly (Network tab's WS filter shows it going straight to the camera, not via the native host); fails with the browser's own TLS rejection on a self-signed cert, same as `ws:`-works/`wss:`-fails behavior already observed pre-fix. |
| TC-12 | Stopping playback cleanly closes the native WS connection | Same device as TC-10, stream playing | Press Stop | The native host's `ws` connection to the camera closes (`wsClose` observed in console logs / no orphaned `node.exe` process lingering 2 s after the last stream closed — see `process.stdin.on('end', ...)`'s cleanup in `wisenet-udp-host.ts`). |
| TC-13 | Non-private-IP `wss://` URL rejected | Checkbox on | Somehow point the stream at a non-LAN host (e.g. a modified `hostname` field) | `wsOpen` is refused (`wsError`, "refusing to proxy to...") before any WebSocket handshake is attempted — same allowlist as TC-6, now also covering the streaming path (SRS FR-10). |
| TC-14 | Switching devices doesn't leak the previous stream's native port | Two devices, both playing over the bypass path | Play device A, Stop, select device B, Play | No leaked connection to device A, and never more than two `node.exe` besides the discovery one: the streams share a process (NFR-6), so device A's has to be closed with `wsClose`. |
| TC-15 | `wsOpen` Digest auth + text frames (window-ui SRS FR-8.15) | `npm run test:unit` (no device needed) | `tests/unit/native-host-ws-digest.test.js`: compiled host vs. a local Digest-protected `ws` server on 127.0.0.1 | With credentials: one 401, one Digest retry, open; `binary: false` arrives as a text frame, default stays binary. Wrong password: `wsError` after exactly one retry. No credentials (RTSP stream): `wsError`, no retry. |
| TC-16 | Cameras share two host processes (NFR-6, NFR-7) | `npm run test:unit` (no device needed) | `tests/unit/shared-native-host.test.js`: the clients with a stand-in port. Several cameras; close one; let a stream time out; end the process | One port for requests and one for streams; answers reach their own camera; the others go on; `wsClose` for the stream that gave up; the port closes 2 s after the last use; after the process ended everybody is told once and all share the next one |
| TC-17 | An answer over 1 MB (NFR-7) | As TC-16 | The compiled host against a local server: a large and a small answer, two streams, one with a large frame | `httpError` and `wsError` for the large ones only; no message over 1 MB |
| TC-18 | Memory with real cameras (ROADMAP M9) | Nine HTTPS cameras, extension, native host installed | Multi-camera view, 3×3; Task Manager | Two `node.exe` (or `wisenet-udp-host.exe`) besides the discovery one, instead of 18. **Not run yet.** The number of processes, and four streams coming back after theirs is killed, are automated with fake cameras: `docs/window-ui/TC.md` TC-EXT-13 |
