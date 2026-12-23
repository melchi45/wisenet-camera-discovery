# PRD — Local WebSocket Discovery Server (native host)

| | |
|---|---|
| Title | Local WebSocket Discovery Server — Product Requirements Document (PRD) |
| Abstract | Goals, non-goals and user-facing behavior of the opt-in `ws://127.0.0.1:<port>/discover` server the native host runs for programs `externally_connectable` cannot reach. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | v1.3.2 |
| Related docs | [MRD](MRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-23 | Youngho Kim | Initial PRD. Defaults agreed with the user: port 47711, token required for clients without an Origin header, allowed origins = `manifest.json`'s `externally_connectable.matches`, no client fallback in the GitHub Pages demo in this release. |
| 1.1 | 2026-12-23 | Youngho Kim | The GitHub Pages demo now uses this server as a fallback (window-ui FR-1.7), requested directly by the user; removed from Non-goals. |

## Goals

1. A program on the same machine can receive the devices the extension discovers by connecting to
   `ws://127.0.0.1:47711/discover` (port configurable), with the same messages the nodejs example
   server's `WS /discover` sends.
2. Off by default; turned on, configured and observed from the ⚙️ Settings dashboard of the
   extension's own window.
3. A LAN device list never reaches a web page the user did not allow, nor another machine.
4. The existing `externally_connectable` channels behave exactly as before.
5. (v1.1) The GitHub Pages demo lists devices from this server when the extension can't be reached
   (window-ui SRS FR-1.7): `?transport=ws|extension` forces a source, `?wsport=` picks the port.

## Non-goals

- Replacing `externally_connectable` (see MRD).
- Exposing anything but discovery: no SUNAPI HTTP proxy, no stream relay, no device settings.
- Running without the browser (no OS service).
- The nodejs example server: it already is a `WS /discover` server and is unchanged.

## User-facing behavior

- ⚙️ → "Local WebSocket discovery server": Enable, Port, Allowed origins (one per line), Token
  (read-only, Copy, Regenerate) and a status line (Off / Starting / Running on … / Waiting for the
  native host / Port already in use / Error).
- Enabling for the first time creates a random token.
- A browser page connects without a token if its origin is listed; any other origin is refused.
- A desktop program (no `Origin` header) connects with `?token=<token>`.
- Changing any setting, or regenerating the token, restarts the server and drops its clients.
- Turning automatic discovery off stops the server along with the native host; the status line
  says it is waiting for the native host.
