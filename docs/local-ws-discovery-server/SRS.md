# SRS — Local WebSocket Discovery Server (native host)

| | |
|---|---|
| Title | Local WebSocket Discovery Server — Software Requirements Specification (SRS) |
| Abstract | Functional and security requirements for the native host's opt-in local WebSocket discovery server, its control from `background.ts`, and its settings UI. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | v1.3.2 |
| Related docs | [MRD](MRD.md) · [PRD](PRD.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-23 | Youngho Kim | Initial SRS. |
| 1.1 | 2026-12-23 | Youngho Kim | Added FR-5 (GitHub Pages client, window-ui FR-1.7). |
| 1.2 | 2026-12-29 | Youngho Kim | FR-1.2: the host tells how to start it as an MCP server. Added FR-4.5: copy the MCP settings (ROADMAP F37). |
| 1.3 | 2026-12-29 | Youngho Kim | Added FR-6: a file with the port and token, for MCP servers on this computer. |
| 1.4 | 2026-12-29 | Youngho Kim | Added FR-7 (MCP over HTTP at `/mcp`, ROADMAP F37 MCP-1) and FR-4.6 (copy its settings). FR-1.2: `mcp.path`. FR-2.7 names the exception. |
| 1.5 | 2026-12-29 | Youngho Kim | FR-1.2: `mcp.tokenFile`. FR-4.5: the copied settings have no token when the host wrote the file of FR-6. |
| 1.6 | 2026-12-30 | Youngho Kim | Added FR-4.7 (copy the command for Claude Code, ROADMAP F37 MCP-2). |
| 1.7 | 2026-12-30 | Youngho Kim | FR-7.6: a search that was refused by the limit is repeated (#137). |

## FR-1: Native host server

- **FR-1.1**: `{command:'discoveryServerStart', port, allowedOrigins, token}` starts a WebSocket
  server on `127.0.0.1:<port>`, path `/discover`. An invalid/missing `port` falls back to 47711;
  `port: 0` picks a free port (tests). A start while running restarts with the new config.
- **FR-1.2**: On listening the host sends `{type:'discoveryServerStarted', port}` with the actual
  port. **v1.2**: also `mcp: {command, args}`, how an AI app starts this program as an MCP server; over stdio only, never
  to a WebSocket client. **v1.3**: and `path`, where this server answers MCP over HTTP; an older host has none. **v1.5**: `tokenFile` is true when the file of FR-6 was written. A listen failure sends `{type:'discoveryServerError', code, message}` (e.g. `EADDRINUSE`)
  and leaves no server running.
- **FR-1.3**: `{command:'discoveryServerStop'}` closes every client with code 1001, stops
  listening and sends `{type:'discoveryServerStopped'}`.
- **FR-1.4**: When stdin closes (the extension disconnected), the server stops with the host.
- **FR-1.5**: Every parsed scan reply goes to the extension over stdio as before AND to every
  client as `{type:'device', device}` — the same legacy device object, the same message shape as
  `src/nodejs/examples/server.ts`'s `WS /discover`.
- **FR-1.6**: The host keeps the latest device per `chIP` (at most 4096) and replays them to each
  client on connect.
- **FR-1.7**: A client text message `{"type":"start-discovery"}` re-broadcasts the discovery
  request and answers `{type:'sent'}`. At most one per 2 s across all clients; extra requests in
  that window are dropped silently. If UDP discovery is not started, answers
  `{type:'error', message:'discovery is not running'}`.
- **FR-1.8**: Invalid JSON answers `{type:'error', message:'invalid JSON'}`; any other request
  `{type:'error', message:'unknown request'}`; binary frames are ignored.

## FR-2: Access control (upgrade request)

Checked in this order; the first failure answers the HTTP status and closes the socket.

- **FR-2.1**: Path other than `/discover` → 404.
- **FR-2.2**: `Host` header hostname not `127.0.0.1`, `localhost` or `[::1]` → 403 (DNS rebinding).
- **FR-2.3**: `Origin` header present and not exactly one of `allowedOrigins` (case-insensitive,
  trailing `/` ignored) → 403. A valid token does not override this.
- **FR-2.4**: `Origin` header absent and `token` query parameter not equal to the configured token
  (constant-time compare) → 401. An empty configured token rejects every such client.
- **FR-2.5**: 16 clients already connected → 503.
- **FR-2.6**: Client messages are limited to 4096 bytes.
- **FR-2.7**: Nothing other than FR-1.5..FR-1.8 and FR-7 is reachable over this server.

## FR-3: Extension control (`background.ts`)

- **FR-3.1**: The setting is `chrome.storage.local['localDiscoveryServer']` =
  `{enabled, port, allowedOrigins, token}`; defaults `{false, 47711, ['http://my.localhost',
  'https://melchi45.github.io'], ''}`. Ports outside 1024..65535 fall back to 47711.
- **FR-3.2**: On a new native host connection, and on every change of that key, `background.ts`
  sends `discoveryServerStart` (enabled) or `discoveryServerStop` (disabled). `socket.start()` on
  an already-connected host does not restart the server.
- **FR-3.3**: Enabled with an empty token → a random 48-hex-digit token is generated and saved
  first; the resulting change starts the server.
- **FR-3.4**: Status is kept in `chrome.storage.session['localDiscoveryServerStatus']` =
  `{state, port?, mcp?, code?, message?, updatedAt}`, `state` one of `off`, `waiting-for-host`,
  `starting`, `running`, `error`. Host disconnect or `socket.stop()` re-evaluates it.
- **FR-3.5**: The host's `discoveryServer*` messages are consumed by `background.ts` and never
  reach `socket.ts`'s own message handling. `socket.ts` is unchanged.
- **FR-3.6**: `onMessageExternal`/`onConnectExternal` and `manifest.json` are unchanged.

## FR-4: Settings UI

- **FR-4.1**: `src/shared-v2/` appends a "Local WebSocket discovery server" section
  (`#settings_local_discovery_server`) to `#settings_form`, only when `IS_EXTENSION`.
- **FR-4.2**: Controls: `#settings_lds_enabled`, `#settings_lds_port`,
  `#settings_lds_allowed_origins` (one per line), `#settings_lds_token` (read-only) with
  `#settings_lds_token_copy` and `#settings_lds_token_regenerate`, status `#settings_lds_status`.
- **FR-4.3**: An out-of-range port is ignored (not saved), like the rest of the dashboard.
- **FR-4.5** (v1.2, v1.5): `#settings_lds_mcp_copy` copies `{"mcpServers": {"wisenet": {command, args}}}`. Only when `mcp.tokenFile` is
  not true (an older host, or the file could not be written), it adds `env` with the token in `WISENET_DISCOVERY_TOKEN`, and
  `WISENET_DISCOVERY_PORT` for a port other than 47711; the hint then says that the text contains the token. Enabled only while the server runs and the
  host told its path; `#settings_lds_mcp_hint` says what to do otherwise (turn the server on, or update an older host).
- **FR-4.6** (v1.3): `#settings_lds_mcp_http_copy` copies `{"mcpServers": {"wisenet": {type: "http", url, headers}}}` with the actual port and
  the token as `Authorization: Bearer`. Enabled only while the server runs and the host told `mcp.path`; otherwise
  `#settings_lds_mcp_http_hint` says that the host is older.
- **FR-4.7** (v1.6): `#settings_lds_mcp_claude_copy` copies `claude mcp add wisenet --scope user "--" <program> …` with the program, arguments and, if
  needed, token of FR-4.5 (`--env`). The text is the same for PowerShell, `cmd` and bash, except that a Windows path with `$` or a backtick gets
  PowerShell's single quotes, which `cmd` does not know. Enabled like FR-4.5.
- **FR-4.4**: The section re-renders on changes to either storage key, from any window.

## FR-5: GitHub Pages client (v1.1)

- **FR-5.1**: The static demo is a client of this server as specified in window-ui SRS FR-1.7: it
  connects without a token (its `Origin` must be allowed, and is by default), reads `device`
  messages, and sends `start-discovery` for Start Discovery.
- **FR-5.2**: The server needs no change for it. A different port is reached with `?wsport=`.

## FR-6: File for MCP servers (v1.3)

So that an AI app's settings need no token (`src/nodejs/localServerFile.ts`).

- **FR-6.1**: When the server listens and its token is not empty, the host writes `{port, token}` (the actual port) to
  `WisenetIPInstaller/local-server.json` in the user's own data folder: `%LOCALAPPDATA%`, `~/Library/Application Support`, or
  `$XDG_DATA_HOME`/`~/.local/share`. It replaces the file in one step. macOS/Linux: only the user can read it (0600).
- **FR-6.2**: The host removes the file when the server stops, restarts or ends with the host, but only if it still has this
  server's port and token. A host whose port is in use writes nothing.
- **FR-6.3**: A file that cannot be written does not keep the server from starting; the host says so on stderr, without the token.
- **FR-6.4**: The MCP server reads the file before each use, so a server that is turned on later, or gets a new token or port, is found
  without a restart. `WISENET_DISCOVERY_TOKEN` (with `WISENET_DISCOVERY_PORT`) is used instead when it is set.
- **FR-6.5**: A missing or unusable file, or one left by a host that was killed, means an own broadcast, as without a token.
- **FR-6.6**: The checks of FR-2 are unchanged.

## FR-7: MCP over HTTP (v1.4)

The tools, events and protocol answers are those of the stdio server (`docs/mcp-server.md`). This is only the transport: "Streamable
HTTP" of MCP 2026-07-28, and of 2025-03-26 to 2025-11-25 without sessions.

- **FR-7.1**: `POST /mcp` with `Content-Type: application/json` (else 415) and one JSON-RPC message of at most 64 KiB (else 413). Other methods
  get 405 with `Allow: POST`: there is no listening stream and no session. No CORS headers.
- **FR-7.2**: Checked before that, in this order: path (`/discover` 426, any other 404), `Host` as in FR-2.2 and `Origin` as in FR-2.3 (403), then
  the token in `Authorization: Bearer` (401). **The token is needed also with an allowed `Origin`**, and `?token=` is not read. An empty
  configured token refuses everybody.
- **FR-7.3**: A request is answered with one JSON object, a notification with 202 and no body. `events/stream` is answered with
  `text/event-stream`, which lasts until the client closes the connection; that ends the subscription.
- **FR-7.4**: With MCP 2026-07-28 the headers `MCP-Protocol-Version`, `Mcp-Method` and, for `tools/call`, `Mcp-Name` (also in its Base64 form) have to
  repeat the body, else 400 with error -32020. An unsupported version is 400 with -32022, incomplete `_meta` 400 with -32602, an unknown
  method 404 with -32601 (200 for earlier versions).
- **FR-7.5**: At most 32 requests are open at once, subscriptions included; one more gets 503.
- **FR-7.6**: Devices come from this host: the list of FR-1.6 with one entry per MAC address, and new searches through the broadcast of FR-1.7 with
  its 2-second limit. Searches at the same time share one broadcast. It never opens a second UDP socket. `find_problems` and the watch need
  the answers to a broadcast of their own: refused by the limit, they ask again 2.5 seconds after the round, at most twice.
- **FR-7.7**: Changes are watched from the first request for them until the server stops, once for all clients.
- **FR-7.8**: Stopping or restarting the server closes every HTTP connection, so an old token ends at once.
