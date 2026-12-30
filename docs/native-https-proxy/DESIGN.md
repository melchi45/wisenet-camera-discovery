# DESIGN — Native-Host HTTPS Proxy for Untrusted Camera Certificates

| | |
|---|---|
| Title | Native-Host HTTPS Proxy for Untrusted Camera Certificates — Design Document |
| Abstract | `SunapiManager.attach()`/`Transport.createWebSocket()` feasibility findings, the request/streaming architecture, security design, and alternatives rejected. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | v1.0.2 |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-08-26 | Youngho Kim | Initial DESIGN for the native-host HTTPS proxy feature. |
| 1.1 | 2026-08-28 | Youngho Kim | Added Title/Abstract/Author/Milestone/History metadata. |
| 1.2 | 2026-12-14 | Youngho Kim | `wsOpen` optional `username`/`password` (one Digest retry on a 401 upgrade) and `wsSend` optional `binary: false` (text frame), for window-ui SRS FR-8.15's SIP call status DataStream. Defaults unchanged for the RTSP stream. |
| 1.3 | 2026-12-29 | Youngho Kim | The client is chosen in `src/shared-v2/modules/sunapiLogin.ts`, which also sends HTTP logins through the host (window-ui SRS FR-4.13). |
| 1.4 | 2026-12-30 | Youngho Kim | Added "Shared host processes": `sharedNativeHost.ts` replaces one native messaging port per client and per stream (ROADMAP M9). |

## Feasibility finding: `SunapiManager.attach()` is a supported extension point

The vendored `@melchi45/rtsp-over-websocket` package's `SunapiManager` class
(`window.SunapiManager`, exposed to `window.ts` via `legacy-globals-bridge.js`) already has a
public seam for exactly this kind of substitution — confirmed against its shipped
`dist/types/network/http/SunapiManager.d.ts`:

```ts
interface SunapiClientLike {
  get(uri, jsonData, successFn, failFn, scope, isAsyncCall?, isText?, withoutSeqId?): void;
  post?(...args): void;
  setTimeout(timeout: number): void;
  getAuthInfo(): unknown;
}
declare class SunapiManager {
  get sunapiClient(): SunapiClientLike | null;
  set sunapiClient(v: SunapiClientLike | null);
  getSunapiClient(): SunapiClientLike | null;
  attach(v: SunapiClientLike): void;
  dettach(): void;
  init(info: SunapiManagerDeviceInfo): Promise<unknown>;
  getVideoSource(): Promise<unknown>;
  // ...getDeviceInfo, getVideoProfilePolicyAll, getTimezoneInfo, getDateInfo, etc.
}
```

Every SUNAPI method other than `init()` calls `this._sunapiClient.get(...)` through a private
`request()` helper — so once a `SunapiClientLike` is `attach()`ed, `window.ts`'s existing
`.then()` chain in `initSunapiManager()` needs **no changes** for anything after the first call.

**The one wrinkle**: `SunapiManager.init()` itself always constructs its own internal,
browser-XHR-based client (`XO`, minified as `class XO { constructor(e, n = () => new
XMLHttpRequest())` in the bundled `rtsp-over-websocket.esm.js`) and performs the first
`/stw-cgi/attributes.cgi` GET **before returning**, ignoring anything already `attach()`ed. So the
native-proxy path cannot call `SunapiManager.init()` at all — `NativeSunapiClient.initDevice()`
(`src/common/scripts/nativeSunapiClient.ts`) replicates `init()`'s few lines of device
normalization and issues that first GET itself, then `window.ts` calls
`getSunapiManager().attach(nativeSunapiClient)` so every later call in the chain transparently uses
it.

This means the feature needs **no fork of the vendored package and no monkey-patching of global
`XMLHttpRequest`** — see "Alternatives rejected" below for why that mattered.

## Second feasibility finding: `Transport.createWebSocket()` for the streaming connection

The SUNAPI REST proxy above doesn't touch the actual video streaming connection —
`<rtsp-over-websocket>` opens `wss://<camera>/StreamingServer` as a plain browser `WebSocket`
directly, which is independently subject to the same TLS validation. Confirmed against a real
device: `ws://` works, `wss://` fails, and — unlike the SUNAPI case — registering a manual browser
certificate exception for the same host (visiting its `https://` URL and clicking through the
warning) did **not** make the `wss://` connection start working either, so this needed its own fix
rather than being covered by that workaround.

The vendored package has the same kind of seam here too, one layer short of reachable:

- `Transport.createWebSocket(serverAddr)` (`src/player/network/transport/Transport.ts:342-344` in
  the package source) is a `protected` method whose own doc comment already says *"Overridable
  factory so tests can inject a fake socket instead of opening a real connection."* `Transport` and
  its `WebSocketLike` interface are already exported from the package's public entry point.
- `StreamPlayer`'s constructor already accepts an optional `transportFactory` (4th parameter),
  defaulting to `(serverAddr) => new Transport(serverAddr)` inside `RtspClient`.
- The one gap: the custom element's `play()` called `new StreamPlayer(this.info, sunapiClient)` —
  never passing a `transportFactory` through, and nothing on the element exposed a way to supply
  one from outside.

Unlike the SUNAPI case, this gap **did** need a small, additive change to the vendored package
(the user's own — not a fork of a third-party dependency): a `transportFactory` getter/setter on
`RTSPOverWebSocket`, mirroring the existing `sunapiClient` property's pattern immediately above it
in the source, threaded through to the one `new StreamPlayer(...)` call site in `play()`. Nothing
about `Transport`'s own RTSP/RTP interleaved-frame demultiplexing needed to change or be
reimplemented — `NativeTransport` (see below) subclasses the real `Transport` and overrides only
`createWebSocket()`, inheriting everything else.

## Architecture

```mermaid
sequenceDiagram
  participant UI as window.ts (initSunapiManager)
  participant NSC as nativeSunapiClient.ts
  participant Host as wisenet-udp-host.ts (native host)
  participant Cam as Camera/NVR (self-signed HTTPS)

  UI->>NSC: new NativeSunapiClient(device)
  UI->>UI: getSunapiManager().attach(nativeSunapiClient)
  UI->>NSC: initDevice(device)
  NSC->>Host: connectNative + {command:"httpRequest", requestId, url:"/stw-cgi/attributes.cgi", ...}
  Host->>Cam: HTTPS GET (rejectUnauthorized:false)
  Cam-->>Host: 401 WWW-Authenticate: Digest ...
  Host->>Host: compute Digest response (RFC 7616, node:crypto)
  Host->>Cam: HTTPS GET + Authorization: Digest ...
  Cam-->>Host: 200 OK + attributes.cgi body
  Host-->>NSC: {type:"httpResponse", requestId, status:200, body}
  NSC-->>UI: Promise resolves with attributes
  UI->>UI: getSunapiManager().getVideoSource() ... (unchanged chain,\nrouted through the same attach()ed client)
```

Streaming (independent of the SUNAPI flow above — set once before the first `play()`):

```mermaid
sequenceDiagram
  participant UI as window.ts (initSunapiManager)
  participant NT as nativeWebSocketTransport.ts
  participant Host as wisenet-udp-host.ts (native host)
  participant Cam as Camera/NVR (self-signed wss://)

  UI->>UI: getSelectedPlayer().transportFactory = createNativeTransportFactory()
  Note over UI: play() later constructs StreamPlayer,<br/>which builds RtspClient/Transport via this factory
  NT->>NT: Transport.Connect() calls the overridden createWebSocket()
  NT->>Host: connectNative + {command:"wsOpen", connectionId, url:"wss://.../StreamingServer"}
  Host->>Cam: TLS WebSocket handshake (rejectUnauthorized:false)
  Cam-->>Host: 101 Switching Protocols
  Host-->>NT: {type:"wsOpen", connectionId}
  NT-->>UI: onopen() — Transport proceeds exactly as with a real WebSocket
  loop RTSP/RTP frames, both directions
    NT->>Host: {command:"wsSend", connectionId, data:base64}
    Host->>Cam: binary WS frame
    Cam-->>Host: binary WS frame
    Host-->>NT: {type:"wsMessage", connectionId, data:base64}
    NT-->>UI: onmessage({data: ArrayBuffer})
  end
```

### Components

- **`src/chrome-extension/native-host/wisenet-udp-host.ts`** — extended with one new command,
  `httpRequest`, alongside its existing UDP-discovery `start`/`broadcast`/`stop`. Same process,
  same registration (`com.wisenet.ipinstaller`) — see [SRS.md](SRS.md)'s NFR-4. Implementation:
  Node's `https`/`http` modules with `rejectUnauthorized: false` for the HTTPS case (this process
  runs outside the browser's trust store entirely; that flag affects only requests this host
  itself makes), plus a from-scratch RFC 7616 Digest implementation using `node:crypto` (the
  vendored package's own digest logic — `XO.digestSchema`/`setDigestHeader` — is a private,
  minified internal of that package and not exported for reuse). An IP-literal allowlist
  (`isAllowedProxyHost`) rejects anything that isn't a private/loopback/link-local address before
  a request is attempted — see [SRS.md](SRS.md) NFR-2.

- **`src/common/scripts/nativeSunapiClient.ts`** (new) — the `SunapiClientLike` implementation.
  Vite-bundled into `window.js` via a real `import` in `window.ts` (unlike `socket.ts`, which stays
  a classic global script for `background.ts`'s `importScripts()` — this class only ever runs in
  `window.html`'s own context, never the service worker, so it has no reason to share that
  constraint). Sends through `sunapiHost` (see [Shared host processes](#shared-host-processes)), which is
  separate from `background.ts`'s long-lived discovery port (`socket.hostPort`) and so independent of
  discovery — see [SRS.md](SRS.md) NFR-5. Tracks its in-flight requests in a
  `Map<requestId, {successFn, failFn}>`.

- **`src/shared/window.ts`** — `initSunapiManager()` branches once, at the top, on
  `use_native_tls_proxy_checkbox`'s checked state (only meaningful when `IS_EXTENSION`, per
  [SRS.md](SRS.md) FR-2), choosing between the existing `getSunapiManager().init(device)` call and
  `nativeSunapiClient.initDevice(device)` + `attach()`. Everything from `.then(attributes => {...`
  onward is the pre-existing chain, unmodified. A module-level `nativeSunapiClient` variable
  (mirroring the existing `sunapiManager` singleton-per-selected-player comment just above it) is
  closed and replaced on each run, so a stale native port from a previous device never lingers.

- **`src/shared/window.html`** — one new checkbox, `use_native_tls_proxy_checkbox`, in a
  `native_tls_proxy_field` div next to the existing HTTP/HTTPS radio buttons; hidden via
  `style.display = "none"` outside the extension.

- **`wisenet-udp-host.ts`** (streaming) — the same file, extended again with `wsOpen`/`wsSend`/
  `wsClose`, using the `ws` npm package (Node has no built-in WebSocket *client*) with
  `rejectUnauthorized: false` and the same `isAllowedProxyHost` allowlist as `httpRequest`. Binary
  frames cross native messaging base64-encoded (JSON-only protocol) in both directions.
  Later extension (window-ui SRS FR-8.15, SIP call status over `wss://<device>/ws/datastream`):
  `wsOpen` takes optional `username`/`password` — on a `401` + `WWW-Authenticate: Digest` upgrade
  response the host reconnects once with an `Authorization: Digest` header (same
  `buildDigestAuthHeader()` as `httpRequest`; a second 401 is reported as `wsError`) — and `wsSend`
  takes optional `binary: false` to send a text frame. Both default to the original behavior, so
  the RTSP `/StreamingServer` stream (no credentials, binary) is unaffected.

- **`src/common/scripts/nativeWebSocketTransport.ts`** (new) — `NativeWebSocketLike implements
  WebSocketLike`. All streams share `streamHost`
  (see [Shared host processes](#shared-host-processes)). `NativeTransport extends Transport` (the real class, reached via the ambient `Transport`
  global set by `legacy-globals-bridge.js` — see that file's own comment — rather than a real ES
  `import`, for the same CSP/Worker-asset re-inlining reason `nativeSunapiClient.ts` never imports
  the vendored package as a value; `import type` for the `WebSocketLike`/`TransportFactory`
  *types* is fine and used freely, since types are fully erased before Vite's bundler runs and
  carry no re-inlining risk — only a value import pulls real code into the bundle).

  **Load-order constraint, found the hard way against a real device**: `class NativeTransport
  extends Transport { ... }` must be declared *inside* `createNativeTransportFactory()`, not at
  this file's top level. A class's `extends` clause evaluates the moment the class statement
  itself runs — unlike referencing an ambient global inside a method body, which only runs on some
  later call. `window.js` (classic, non-deferred) executes before `legacy-globals-bridge.js` (a
  deferred `<script type="module">`) has set `window.Transport` — a top-level `class ... extends
  Transport` here throws `ReferenceError: Transport is not defined` the instant the module loads,
  aborting the rest of `window.js`'s setup (the exact same failure class as `MEMORY.md`'s
  `#broadcast`/`#usegmttime` entries). If this file is ever refactored, keep the class declaration
  inside the factory function — see `MEMORY.md`'s entry on this for the full incident.

- **`src/shared/window.ts`** — the same `initSunapiManager()` branch that builds
  `nativeSunapiClient` also sets `getSelectedPlayer().transportFactory` to
  `createNativeTransportFactory()` (or `undefined` on the non-bypass path). Must happen before the
  first `play()` — the element only ever constructs its internal `StreamPlayer` once, baking in
  whatever `transportFactory` was set at that moment.

## Shared host processes

`src/common/scripts/sharedNativeHost.ts` (ROADMAP M9). Until v1.5.6 every `NativeSunapiClient` and every
stream had a port, and so a process, of its own: nine tiles, eight of them HTTPS, ran 18 processes with
about 1.1 GB. The host always told its work apart by `requestId` and `connectionId`, so only the page
changed, and a host registered earlier works with it.

| Process | For | Not for |
|---|---|---|
| `sunapiHost` | the requests of every `NativeSunapiClient` | — |
| `streamHost` | every `NativeWebSocketLike`: video, SIP call status | — |
| `NativeHttp` (window-ui) | Check devices, Test network, saved accounts | its `close()` ends the requests in progress by ending the process |
| `socket.hostPort` (`background.ts`) | discovery, local server | the page's cameras |

- **Two, not one.** What ends a process ends all its work, and a login must not be able to end the video.
  One process less would save 60 to 70 MB.
- **Lifetime.** An open id or a client that is not closed keeps the process; it ends 2 s after the last, so
  that the next page of cameras or a new Connect finds it running.
- **Giving up is said, not implied.** A stream that failed or timed out used to end its process, and with it
  the connection to the camera. Now it sends `wsClose`.
- **A closed client's request** still finishes in the host (15 s at most); its answer is dropped.
- **When a process ends**, the port is dropped before the listeners are told, so that one that tries again
  at once starts the next process and the others join it. Only `open()` starts a process: a new one would
  not know the id of a `wsSend` or `wsClose`. The player connects a playing stream again after 500 ms; one
  that had not started yet runs into the tile's timeout and its **Try again** button.
- **1 MB.** Chrome ends the connection on a longer message from the host. `sendMessage()` answers with
  `httpError` or `wsError` for that id instead. This part needs the new host (`install-host`).

Measured with a fake camera and nine `ws://` streams, without TLS and without the browser (Windows, 12 s, one run each):

| Stream processes | Per stream | Working set | CPU, of one core |
|---|---|---|---|
| 9 | 6 Mbps | 600 MB | 15% |
| 1 | 6 Mbps | 70 MB | 6% |
| 1 | 15 Mbps | 70 MB | 16% |

## Error-shape contract

See [SRS.md](SRS.md)'s "Interfaces" section for the exact contract `NativeSunapiClient` must
match — this was derived by reading the vendored library's own minified `send()`/`request()`
implementations rather than assumed, since getting it wrong would silently break `window.ts`'s
existing `error instanceof SunapiError` branch for one of the two paths (subsequent calls reject
with a **plain object**, not a `SunapiError`, in the real library — easy to get backwards).

## Security design

- **Opt-in only, per-session**: the checkbox defaults off; nothing about this feature is active
  unless explicitly enabled for the device currently being configured. See [MRD.md](MRD.md) for why
  this isn't automatic. HTTP logins use the host without it (v1.3): no certificate is ignored there.
- **IP-literal allowlist** (NFR-2): the single largest risk of "a local process that will make
  HTTPS requests while ignoring certificate errors" is it becoming a general SSRF-with-TLS-bypass
  primitive. Restricting it to RFC1918/loopback/link-local literal IPs means it can only ever reach
  a device on the same LAN segment (or the machine itself) — never a public host, and never via a
  DNS name (which could resolve somewhere unexpected).
- **Not reachable via `onMessageExternal`** (NFR-3): `background.ts`'s existing
  `chrome.runtime.onMessageExternal` listener (which already accepts `{discovery, window, launch}`
  messages from other extensions/pages, by design, for discovery) is deliberately **not** extended
  to accept `httpRequest`. Only the page's own native ports can issue this command.
- **Credentials stay on the wire the user already trusts**: `username`/`password` travel from
  `window.ts` to the native host over the native-messaging channel (already how discovery works),
  and from the native host to the camera the same way the browser's own XHR client would have sent
  them (Basic/Digest per the device's challenge) — this feature changes *which process* makes the
  HTTPS call, not what credentials are sent or how.

## Alternatives rejected

- **A global `XMLHttpRequest` shim inside `window.html`**, intercepting every `new
  XMLHttpRequest()` (including the vendored player's own internal ones) and rerouting matching
  calls through the native host. Rejected: this would require re-implementing the full
  `XMLHttpRequest` interface faithfully (readyState transitions, `onreadystatechange` timing,
  `getResponseHeader`, `status`/`statusText`, sync vs. async) as a shim wrapping every XHR use on
  the page, is fragile against any future change to how the vendored package makes requests
  internally, and reaches further into that package's behavior than this repository controls or
  wants to depend on. `SunapiManager.attach()` is a narrower, intentional seam that achieves the
  same outcome for the one class of request (`SunapiManager`'s own SUNAPI calls) this feature
  actually needs to affect.
- **Forking/patching the vendored `@melchi45/rtsp-over-websocket` package** to accept a pluggable
  transport in `SunapiManager.init()` itself. Rejected for this change: `attach()` already provides
  everything needed once `init()`'s own first call is replicated client-side (see above); forking a
  private, separately-versioned dependency for one call site's behavior isn't warranted here. See
  `MEMORY.md`'s "`@melchi45/rtsp-over-websocket` stays un-bundled" entry for this repo's general
  stance on treating that package as an external dependency, not code to modify in place.
- **A second, separate native messaging host** dedicated to HTTP proxying. Rejected: would require
  a second host manifest, a second registry/`NativeMessagingHosts` entry, and a second install
  step for every existing user — see `native-host/README.md`'s install section. Extending the
  existing host's message protocol with one new command achieves the same result with zero
  additional installation burden (NFR-4). The streaming relay reuses the same host and connection
  for the same reason.
- **Reimplementing `TransportLike` directly** (the higher-level interface `RtspClient`'s
  `transportFactory` actually returns — `SetCallback`/`Connect`/`Disconnect`/`SendRtspCommand`/
  `SendRtpData`/`init()`) as a from-scratch native-relayed class, bypassing `Transport` entirely.
  Rejected: `TransportLike` is where the RTSP-over-WebSocket interleaved-frame demultiplexing
  (the `$`-prefixed channel markers, magic-number/CR/LF framing) lives — reimplementing it would
  duplicate real protocol logic this repository doesn't own and risk subtly diverging from it.
  Subclassing `Transport` and overriding only `createWebSocket()` (the same pattern
  `SunapiManager.attach()`'s finding used, one layer lower) keeps 100% of that framing logic
  untouched — the relay only ever needs to move raw bytes.
