# TC — Local WebSocket Discovery Server (native host)

| | |
|---|---|
| Title | Local WebSocket Discovery Server — Test Cases (TC) |
| Abstract | Automated cases against the real compiled native host (`tests/unit/native-host-discovery-server.test.js`), one Playwright case, and manual cases for the extension wiring. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | v1.3.2 |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-23 | Youngho Kim | Initial TC. TC-LDS-1..8 and TC-LDS-15 automated (`npm run test:unit`), TC-LDS-9 automated (Playwright, window-ui TC-102), TC-LDS-10..14 manual. |
| 1.1 | 2026-12-23 | Youngho Kim | Added TC-LDS-16 (Pages client, `tools/static-demo-ws-check/check.js`) and TC-LDS-17 (manual, real Pages site). |
| 1.2 | 2026-12-29 | Youngho Kim | Added TC-LDS-18..21 (file for MCP servers). |
| 1.3 | 2026-12-29 | Youngho Kim | Added TC-LDS-22..31 (`tests/unit/mcp-http.test.js`, SRS FR-7); FR-4.5 and FR-4.6 are in window-ui TC-EXT-4. |
| 1.4 | 2026-12-29 | Youngho Kim | TC-LDS-18, TC-LDS-19: `mcp.tokenFile`. Added TC-LDS-32. |
| 1.5 | 2026-12-30 | Youngho Kim | Added TC-LDS-33. |
| 1.6 | 2026-12-30 | Youngho Kim | Added TC-LDS-34. |

## Automated — `tests/unit/native-host-discovery-server.test.js`

Spawns `build/node/chrome-extension/native-host/wisenet-udp-host.js` over native-messaging framing.
Discovery uses `broadcastAddress: 127.0.0.1` and a test UDP socket answering with a real
`DEF_RES_SCAN_EXT` packet built by `src/sunapi/request.ts`.

| TC | SRS | Steps | Expected |
|---|---|---|---|
| TC-LDS-1 | FR-1.1, FR-2.3 | Start (port 0); connect with the allowed `Origin`; upgrade with `Origin: https://evil.example`, with and without a valid token | Connects; 403; 403 |
| TC-LDS-2 | FR-2.4 | No `Origin`: no token, wrong token, right token | 401, 401, 101 |
| TC-LDS-3 | FR-2.4 | Start with `token: ''`; no `Origin`, `?token=` | 401 |
| TC-LDS-4 | FR-2.1, FR-2.2 | `Host: attacker.example:<port>` with a valid token; path `/other` | 403; 404 |
| TC-LDS-5 | FR-1.5..FR-1.8 | Client A connected; `start`; client B connects later; B sends `start-discovery` twice; B sends `not json` | stdio and A get the same device; B gets it replayed; exactly one `sent` and one extra UDP request; `invalid JSON` error |
| TC-LDS-6 | FR-1.7 | `start-discovery` before `start` | `discovery is not running` |
| TC-LDS-7 | FR-1.2 | Start on a port held by another listener | `discoveryServerError`, `code: EADDRINUSE` |
| TC-LDS-8 | FR-1.3 | Connected client; `discoveryServerStop` | `discoveryServerStopped`; client closed with 1001; port no longer accepts |
| TC-LDS-15 | FR-1.1, FR-3.2 | Connected client; `discoveryServerStart` again on the same port with a new token | `discoveryServerStarted` on the same port (no `EADDRINUSE`); client closed with 1001; old token 401, new token 101 |
| TC-LDS-18 | FR-6.1, FR-6.2 | Start; restart with another token; a second host on the same port; stop; start with `token: ''`; start, then close stdin | File has port and token; the new token; unchanged; gone; none; gone |
| TC-LDS-19 | FR-6.3 | A file in the place of the `WisenetIPInstaller` folder; start | Server runs and accepts the token |

## Automated — `local-server-file.test.js` and `mcp-server.test.js`

These tests and the one above run with a user folder of their own (`tests/unit/temp-home.js`).

| TC | SRS | Steps | Expected |
|---|---|---|---|
| TC-LDS-20 | FR-6.1, FR-6.2, FR-6.4, FR-6.5 | Write, replace, remove; unusable contents; token in the settings and in the file | No draft left, mode 0600 (not on Windows); read as none; the settings win |
| TC-LDS-21 | FR-6.4, FR-6.5 | MCP server without `WISENET_DISCOVERY_TOKEN`: server on, new token and port, off, on again | `browser extension`, `browser extension`, `own broadcast` with a note, `browser extension`; no restart |
| TC-LDS-32 | FR-1.2, FR-4.5 | `buildMcpConfig()` with `tokenFile` true, false and absent; host path unknown; server not running | No `env`; `env` with token and port, twice; nothing to copy, twice |
| TC-LDS-33 | FR-4.7 | `buildClaudeCommand()` with Windows and POSIX paths, spaces, quotes, `$`; with a token; server not running; the text run by bash | The expected text; token and port as `--env`; nothing to copy; the same words |

## Automated — `tests/unit/mcp-http.test.js` (v1.3)

TC-LDS-22..25 use the real host with a fake camera; the others `createMcpHttp()` alone, with short rounds.

| TC | SRS | Steps | Expected |
|---|---|---|---|
| TC-LDS-22 | FR-7.2 | `ping` with the token; other `Host`; other `Origin`; allowed `Origin` with and without the token; wrong token; token in the query; other paths | 200; 403; 403; 200, 401; 401; 401; 404, 426 for `/discover` |
| TC-LDS-23 | FR-7.2 | Start with `token: ''` | 401 |
| TC-LDS-24 | FR-7.6 | `list_devices`; two `discover_devices` at once | The host's device without its password field; one more broadcast |
| TC-LDS-25 | FR-7.8 | `discover_devices` still open; restart with a new token; stop | The open request fails; old token 401, new 200; refused |
| TC-LDS-26 | FR-7.1, FR-7.3, FR-7.4 | `initialize` 2025-11-25, notification, `tools/list`, unknown method, unknown version; GET, DELETE, OPTIONS | No session id; 202; all tools; 200 with -32601; 400; 405 |
| TC-LDS-27 | FR-7.4 | 2026-07-28 with right, encoded, wrong and missing headers, an unknown version, an unknown method, incomplete `_meta` | 200, 200, 400 (-32020), 400 (-32022), 404, 400 (-32602) |
| TC-LDS-28 | FR-7.1 | Broken, empty and `null` JSON, a batch, a response; `text/plain`; 70 KB | 400; 415; 413 |
| TC-LDS-29 | FR-7.6 | Discovery off; broadcast limited | Tool error that says so; the known list |
| TC-LDS-30 | FR-7.3, FR-7.5 | Two `events/stream` with the same id, closed; then 32 more and a `ping` | Both start; places free again; 503 |
| TC-LDS-31 | FR-7.6 | Two devices with one IP address: `discover_devices`, `find_problems` | Both listed; one `ipConflict` |
| TC-LDS-34 | FR-7.6 | `HostDevices.scan()` with a broadcast refused twice, always, or discovery off | The answers to the third one only; an error that says so; an error at once |

## Automated — Playwright

| TC | SRS | Steps | Expected |
|---|---|---|---|
| TC-LDS-9 | FR-4.1 | nodejs page (`IS_EXTENSION` false), open ⚙️ | Dashboard renders; `#settings_local_discovery_server` absent. `log-archive-and-settings.spec.ts` TC-102. |

## Automated — static demo client (v1.1)

| TC | SRS | Steps | Expected |
|---|---|---|---|
| TC-LDS-16 | FR-5, window-ui FR-1.7 | `WISENET_STATIC_DEMO=1 npm run build`, then `node tools/static-demo-ws-check/check.js` | All five checks pass (window-ui TC-107) |

## Manual — extension (Windows, native host installed, automatic discovery on)

| TC | SRS | Steps | Expected |
|---|---|---|---|
| TC-LDS-10 | FR-3.2..FR-3.4, FR-4.2 | ⚙️ → enable | Token appears; status "Running on ws://127.0.0.1:47711/discover" |
| TC-LDS-11 | FR-1.5, FR-2.4 | `npx wscat -c "ws://127.0.0.1:47711/discover?token=<token>"` | Known devices arrive as `{"type":"device",...}`; `{"type":"start-discovery"}` answers `sent` |
| TC-LDS-12 | FR-1.2, FR-3.4 | Same setting in Chrome and Edge, both running | The second shows "Port already in use" |
| TC-LDS-13 | FR-3.2 | Regenerate the token while wscat is connected | wscat disconnected; old token refused, new token accepted |
| TC-LDS-14 | FR-3.4, FR-3.6 | Turn automatic discovery off; check the Pages demo still lists devices via the extension | Status "Waiting for the native host"; port closed; `externally_connectable` path unaffected when discovery is on again |
| TC-LDS-17 | FR-5 | Server enabled in ⚙️; open https://melchi45.github.io/wisenet-camera-discovery/window.html?transport=ws in Chrome/Edge (add `&wsport=<port>` if not 47711) | Banner `connected-ws`, devices listed. Record whether a Local Network Access prompt appears |
