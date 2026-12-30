# DESIGN — Local WebSocket Discovery Server (native host)

| | |
|---|---|
| Title | Local WebSocket Discovery Server — Design |
| Abstract | Where the server lives, how the extension drives it without touching `socket.ts`, why its setting is in `chrome.storage` rather than the dashboard's `localStorage`, and the security model. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | v1.3.2 |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [SRS](SRS.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-23 | Youngho Kim | Initial design. |
| 1.1 | 2026-12-23 | Youngho Kim | Pages client (window-ui FR-1.7); Windows port-block reservation note under "Port conflicts"; Open item narrowed to the real https page. |
| 1.2 | 2026-12-29 | Youngho Kim | `mcpCommand()` in the host: the extension cannot find out where the host is installed, so the host says it (SRS FR-1.2, FR-4.5). |
| 1.3 | 2026-12-29 | Youngho Kim | "File for MCP servers" (SRS FR-6). |
| 1.4 | 2026-12-29 | Youngho Kim | New "MCP over HTTP" section and `mcpHttp.ts` (SRS FR-7). The Host and Origin check is shared (`checkHostAndOrigin()`), the rate-limited broadcast too (`broadcastForClient()`). |
| 1.5 | 2026-12-29 | Youngho Kim | The host says whether it wrote the file (`mcp.tokenFile`), so ⚙️ copies the token only when it is needed. |
| 1.6 | 2026-12-30 | Youngho Kim | SRS FR-7.6: `untilSent()` of `src/nodejs/mcpDevices.ts` repeats a refused search, for this server and the stdio one. |

## Data flow

```
UDP reply ──► native host (wisenet-udp-host.ts) ──stdio──► background.ts ──► externally_connectable (unchanged)
                     │
                     └──► ws://127.0.0.1:<port>/discover ──► local clients (new, opt-in)
```

The server is in the native host, not behind `background.ts`, because (1) an MV3 service worker
cannot listen, and (2) the host already has every parsed device first; relaying through the
service worker would add a hop and tie delivery to service-worker suspension.

## Files

| File | Role |
|---|---|
| `src/chrome-extension/native-host/wisenet-udp-host.ts` | "Local WebSocket discovery server" section: `startDiscoveryServer()`, `stopDiscoveryServer()`, `checkDiscoveryClient()`, device cache, fan-out from the UDP `message` handler. Kept in the same file so `scripts/build.js`'s single-file host copy needs no change. |
| `src/chrome-extension/native-host/mcpHttp.ts` | MCP over HTTP: `createMcpHttp()`, its device source `HostDevices`, header checks and status codes. `esbuild` bundles it into the host. |
| `src/chrome-extension/background.ts` | Reads the setting, sends start/stop, records status. Wraps `socket.onHostMessage`/`onHostDisconnect`/`start`/`stop`. |
| `src/shared-v2/modules/localDiscoveryServerSettings.ts` | Settings section, mounted from `debugPanels.ts` after `mountSettingsForm()`. |
| `src/nodejs/localServerFile.ts` | Writes, reads and removes the file for MCP servers (SRS FR-6). In `src/nodejs/`, because the npm package's MCP server reads it too. |
| `src/component/settings-dashboard/settings-dashboard.css` | `.sd-settings-section` and friends. |
| `tests/unit/native-host-discovery-server.test.js` | Spawns the real host; TC-LDS-1..8, TC-LDS-15. |

## Driving the host without changing `socket.ts`

`socket.ts` is shared with `window.html` (both `src/shared/` and `src/shared-v2/` builds) and
registers `socket.onHostMessage`/`socket.onHostDisconnect` on the native port inside `start()`,
reading the properties at that moment. `background.ts` replaces those properties right after
`importScripts()` — before any `start()` can run, since every caller is asynchronous (storage
callbacks, events) — so it sees the host's `discoveryServer*` replies first and passes everything
else through. `start`/`stop` are wrapped the same way to (re)apply the setting on a *new* host
connection only: `start()` on a connected host just re-broadcasts, and restarting the server there
would drop its clients. `stop()` needs its own hook because a port's own `disconnect()` fires no
`onDisconnect` on that side.

Only `background.ts`'s host ever receives `discoveryServerStart`; a manual-discovery host spawned
by `window.html` never does, so it never sends the new message types to an unwrapped `socket.ts`.

## Why `chrome.storage`, not the dashboard's `localStorage`

Every other dashboard setting is read by the page that owns it, so `localStorage` was enough (see
`docs/settings-dashboard-component/`). This one is acted on by the service worker, which has no
`localStorage`. The setting is in `chrome.storage.local` (persists); the status in
`chrome.storage.session` (describes the running host, must not survive a browser restart). Both are
readable from `window.html` with the default access level.

The token is generated in two places on purpose: the UI generates one on first save/regenerate so
it can show it at once; `background.ts` generates one if it ever finds `enabled` with an empty
token (e.g. the key was written by something else), so the server never starts token-less.

## Security model

The threat is a web page the user visits reading the LAN device list (IP/MAC/model) or using the
extension to fire LAN broadcasts. A local process is not in scope as an attacker — it already has
the user's privileges and can broadcast UDP itself — but it is still asked for a token so the
server is not an anonymous LAN-recon endpoint.

| Measure | Against |
|---|---|
| Bind `127.0.0.1` only | Other machines; Windows firewall prompt |
| `Host` must be loopback | DNS rebinding (attacker hostname resolving to 127.0.0.1) |
| `Origin` allowlist when present | Arbitrary pages (browsers always send `Origin` on WebSocket, pages cannot forge it) |
| Token when `Origin` absent; empty token fails closed | Anonymous non-browser clients |
| Rate limit on `start-discovery` (2 s, global) | Broadcast flooding |
| 16 clients, 4 KiB messages, ping/pong reaping | Resource exhaustion |
| Discovery only | Escalating to the SUNAPI/stream proxies |

The token travels in the query string. That is acceptable on loopback (nothing logs it in
between); it would not be for a remote server.

## File for MCP servers

An AI app starts the MCP server, so the extension cannot hand it the token, and the user had to copy it. The host now leaves port and
token in a file of the user (SRS FR-6).

- **What it changes in the security model**: nothing for web pages, which cannot read files. A program of the same user can read the
  token, but such a program is no attacker here (see above), and could already read it in the AI app's settings.
- **Not a new token made by the MCP server**: the token is what the extension's server accepts, so both sides need the same one.
- **The environment variable wins over the file**, so existing registrations behave as before. After **Regenerate** they still need the
  new token, or can drop the variable.
- **Two browsers with different ports**: the file has the one that started last. When that one stops, the file is gone although the
  other still runs; the MCP server then sends its own broadcast. Restarting the other's server writes it again.

## MCP over HTTP (v1.4)

`handleLocalHttpRequest()` checks path, `Host`, `Origin` and token, then hands the request to `mcpHttp.ts`. That one creates a
`createMcpHandler()` (`src/nodejs/mcpServer.ts`, the same as for stdio) **per request**: over HTTP the JSON-RPC ids of two clients can be the
same, and a subscription belongs to the connection that asked for it. `McpWatch` is shared.

- **Not `McpDevices`.** The stdio server's device source connects to this server, and falls back to a UDP socket of its own on port 7711.
  In the process that owns both, the first is a detour and the second would take answers away. `HostDevices` reads the host's list directly.
- **Token also with an allowed `Origin`.** The pages in the allowlist need the device list, not MCP. MCP clients are programs and can send a header.
- **No session ids.** 2026-07-28 has none, and they are optional in earlier versions. Nothing here belongs to one client between two requests.
- **`path` in the host's message** tells the page that this host is new enough; it has no other way to know.

## Port conflicts

Chrome and Edge (or two profiles) each spawn their own host. The second gets `EADDRINUSE`, reports
it, and serves nothing; the first serves the same LAN. No hand-off is attempted when the first
exits — re-toggling the setting (or restarting the browser) retries.

`EADDRINUSE` can also come from Windows itself: on the development machine a 4096-port block
(44620–48715, which contains 47711) became unbindable for every process, with nothing listed by
`netstat` or `netsh interface ipv4 show excludedportrange`. The status line then says "Port already
in use"; pick a port outside the block in ⚙️ (and `?wsport=` on the Pages demo).

## Open item

- The Pages fallback (window-ui FR-1.7) is verified end to end from `http://localhost`
  (`tools/static-demo-ws-check/check.js`). TODO: verify Chrome's Local Network Access behavior for
  the real `https://melchi45.github.io` page opening `ws://127.0.0.1` (a permission prompt, or a
  block, would show as `unavailable`).
