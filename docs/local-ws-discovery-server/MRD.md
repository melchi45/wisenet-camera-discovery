# MRD — Local WebSocket Discovery Server (native host)

| | |
|---|---|
| Title | Local WebSocket Discovery Server — Market Requirements Document (MRD) |
| Abstract | Why the extension also offers its UDP discovery results over a localhost WebSocket served by the native host, alongside (not instead of) `externally_connectable`, and the alternatives considered. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | v1.3.2 |
| Related docs | [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-12-23 | Youngho Kim | Initial MRD. Requested directly by the user: compare a WebSocket server with the current `externally_connectable` delivery, then implement it as a parallel, opt-in path. |

## Market context

Discovery results currently leave the extension through two `externally_connectable` channels in
`background.ts`: `onMessageExternal` (three known Wisenet player extensions, by id) and
`onConnectExternal` (the GitHub Pages demo, by origin). Both are Chromium-only, both need the
consumer's id/origin baked into `manifest.json` and a new extension release for every new
consumer, and neither can be used by a program that is not a browser page or extension at all
(desktop VMS tools, scripts, a non-Chromium browser).

## Alternatives considered

| Option | Verdict |
|---|---|
| Keep `externally_connectable` only | Leaves non-Chromium and non-browser consumers unserved; every new consumer is a manifest change + release. |
| **Replace** `externally_connectable` with a localhost WebSocket | Rejected. `externally_connectable` is enforced by Chrome itself; a localhost socket can be reached by any page the user visits and must defend itself. Replacing would weaken the existing consumers' security for no gain to them. |
| WebSocket server in the extension's service worker | Impossible: an MV3 service worker cannot listen on a socket (`chrome.sockets` was Chrome Apps only). |
| Separate always-on daemon / OS service | Extra install step and lifecycle to manage; the native host is already installed and already owns the UDP socket. |
| **Local WebSocket server in the native host, opt-in, in parallel** | Chosen. No new install component, no new dependency (`ws` is already used there), same wire format as the nodejs example server's `WS /discover`. |
| Tell such consumers to run the nodejs example server (`npm run start`) | Still valid and documented; it needs Node.js and a separate process, which is exactly what the extension user does not have running. |

## Risks accepted

- The server exists only while the browser runs with the extension's automatic discovery on (the
  native host lives only while the service worker holds its port).
- A second browser/profile on the same machine cannot also serve on the same port; it reports
  `EADDRINUSE` and the first instance (same LAN, same results) serves.
- Chrome's Local Network Access rules may prompt for, or block, a *public* `https://` page
  connecting to `ws://127.0.0.1`. Not verified; TODO before relying on it for web pages. Desktop
  programs are unaffected.
