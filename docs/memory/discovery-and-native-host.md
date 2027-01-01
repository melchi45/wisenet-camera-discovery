# Discovery, native host, extension window, web demo

Part of the project memory; the index is [`MEMORY.md`](../../MEMORY.md).

## `src/shared/`: one `window.html`/`window.ts` for both the extension and the nodejs example

The nodejs package's example server (`src/nodejs/examples/`) originally had its own 102-line
throwaway static page. Deleted, and replaced with the same `window.html`/`window.ts` the Chrome
extension uses (`src/shared/`, copied into both `dist/` outputs at build time) — see
[docs/architecture.md](../architecture.md) for the full design.

This was a deliberate choice of the *larger* option over a smaller, lower-risk alternative: the
scoping discussion considered extracting just the discovery-table component (search/sort/
selection) into a shared module, leaving the nodejs example on its own minimal page. Full-page
sharing was chosen instead, on the reasoning that both sides already parse the identical raw
SUNAPI device shape (`src/sunapi/response.ts`), making the transport (native messaging host vs.
WebSocket) the only real gap to bridge — see `socket.ts`'s `IS_EXTENSION` branch. The tradeoff
accepted along with this: `src/nodejs/package.json` has no `"files"` allowlist, so the ~1.5MB
Vite bundle is now part of what `npm publish` would ship under `examples/` — acceptable since
that directory is explicitly "reference, not production" per its own docstring.

The nodejs example server also gained real persistent state it didn't have before (a
`knownDevices` cache and a background auto-discovery loop, mirroring `background.ts`'s role for
the extension) — a second deliberate scope decision (full auto-discovery parity, not just
manual "Start Discovery"), made for the same reason: matching the extension's actual behavior
mattered more here than keeping the example minimal.

## Native-host HTTPS proxy for self-signed camera certificates

A camera/NVR's self-signed HTTPS certificate makes Chrome block the SUNAPI request with
`ERR_CERT_AUTHORITY_INVALID` before any extension code runs — full spec/design in
`docs/native-https-proxy/` (PRD/MRD/SRS/DESIGN/TC), summarized here for the non-obvious part of
*why* it's built the way it is.

**The feasibility question was "can we do this without forking the vendored
`@melchi45/rtsp-over-websocket` package or monkey-patching global `XMLHttpRequest`" — and the
answer turned out to be yes**: that package's `SunapiManager` class already exposes `attach()` /
`getSunapiClient()` for substituting its internal HTTP client with anything implementing a small
`SunapiClientLike` interface (confirmed against its shipped `.d.ts`, not just its minified
source). Every SUNAPI call except the very first (`SunapiManager.init()`'s own
`/stw-cgi/attributes.cgi` GET, which always constructs its own client internally and can't be
redirected via `attach()`) goes through that substitutable client already. So
`src/shared/scripts/nativeSunapiClient.ts` only has to replicate `init()`'s few lines of device
normalization for that first call — everything after is unmodified existing code. This is the kind
of "the library already has the seam you need, read the `.d.ts` before assuming you'd have to
fork it" finding worth remembering if a similar substitution need comes up elsewhere against this
same vendored package.

**Security tradeoff, made deliberately, not by default**: the new native-host `httpRequest`
command bypasses TLS certificate validation entirely (`rejectUnauthorized: false`) for whatever
URL it's given. Two things keep that from becoming a general-purpose vulnerability rather than a
narrow, opt-in feature: (1) the extension UI only offers it behind an unchecked-by-default
checkbox, per device/session — never automatic; (2) the native host itself refuses to proxy to
anything that isn't a literal RFC1918/loopback/link-local IP address, so even a compromised
`window.html` couldn't turn this into an arbitrary-URL TLS-bypass fetch. It's also deliberately
**not** wired into `background.ts`'s `onMessageExternal` handler (which already accepts messages
from other extensions/pages for discovery) — only `window.ts`'s own dedicated native port can
issue it.

**Real bug found against an actual device, fixed**: the first version of this feature had no
timeout anywhere in the request path — neither the native host's `https.request()` (Node's HTTP
clients have no default timeout) nor `NativeSunapiClient`'s own wait for a response. Against a
real camera, a stuck request (host process wedged, or a response that never arrives for any
reason) left `initSunapiManager()`'s promise chain pending forever: no console output, no popup,
indistinguishable from the checkbox silently doing nothing — very hard to diagnose from a bug
report alone, since "nothing happened" and "still loading" look identical to the user. Fixed with
two independent timeouts (native host: 15s on the HTTP request itself; `NativeSunapiClient`: 20s
on the whole round trip, covering a wedged host too) plus `console.debug`/`console.warn` logging
at each step, so the same failure now surfaces as a real, loggable error. Worth remembering for
any other feature that adds a native-messaging or cross-process round trip to this codebase:
**always add a client-side timeout independent of whatever timeout the far side claims to have**
— a promise with no timeout at all is a silent hang waiting to happen, and "no error, no popup, no
console output" is nearly impossible to distinguish from "still working" without one.

## Native-host relay extended to the video streaming `wss://` connection

The native-host HTTPS proxy above only covered SUNAPI REST calls — `<rtsp-over-websocket>` opens
its *own* `wss://<camera>/StreamingServer` browser WebSocket directly for the actual video stream,
independently subject to the same TLS validation. Confirmed against a real device this needed its
own fix: `ws://` worked, `wss://` failed, and — surprisingly — registering a manual browser
certificate exception for the same host (the "visit `https://ip/` once and click through" trick
that already fixes plain page navigation and `fetch`/XHR) did **not** make the `wss://` connection
start working. Worth remembering: don't assume a browser TLS exception is scheme/API-universal for
a given host — it can cover regular HTTPS traffic while still leaving a WebSocket upgrade on the
same host failing, at least as observed here (root cause not confirmed, just the empirical result).

**Second `attach()`-style seam found, one layer lower**: `@melchi45/rtsp-over-websocket`'s
`Transport.createWebSocket(serverAddr)` (`src/player/network/transport/Transport.ts` in that
package's own source) is a `protected` method whose own doc comment already says *"Overridable
factory so tests can inject a fake socket instead of opening a real connection"* — and
`StreamPlayer`'s constructor already accepts an optional `transportFactory`, defaulting to
`(serverAddr) => new Transport(serverAddr)`. The only gap was that the custom element's `play()`
never threaded a `transportFactory` through to its internal `new StreamPlayer(...)` call. Unlike
the SUNAPI case, this one **did** need a small, additive change to the vendored package itself (a
`transportFactory` property on the element, mirroring `sunapiClient`'s existing getter/setter
pattern) — but still no fork of third-party code (it's the user's own package) and no
reimplementation of `Transport`'s RTSP/RTP interleaved-frame demultiplexing: `NativeTransport`
subclasses the real `Transport` and overrides only `createWebSocket()`.

**Vite-bundling trap avoided**: the natural way to reference `Transport` from the new
`nativeWebSocketTransport.ts` (Vite-bundled into `window.js`) would be a real `import { Transport }
from '@melchi45/rtsp-over-websocket'` — but that would pull real runtime code from the vendored
package into `window.js`'s bundle, risking exactly the Worker-asset re-inlining CSP break this
repo's "`@melchi45/rtsp-over-websocket` stays un-bundled" decision (see this file's earlier entry)
was written to avoid. Fixed by extending `legacy-globals-bridge.js` (already the established
pattern for `SunapiManager`/`SunapiError`/etc.) to also expose `window.Transport`, and declaring it
ambiently in `types/globals.d.ts` — `nativeWebSocketTransport.ts` subclasses the ambient global,
never importing the class as a real value. `import type { WebSocketLike, TransportFactory }` for
the *types* is fine and used freely — type-only imports are fully erased before Vite's bundler
ever runs, so they carry none of that re-inlining risk; only a value import does. Confirmed after
the fact by checking the built bundle for `ffmpeg`/`audiotranscoderWorker` strings (the real
player's own Worker/wasm asset references) — none present, so the real 2.4MB player build did not
get pulled in a second time.

## Two real bugs found testing the WSS relay against a real device

**`ReferenceError: Transport is not defined`, aborting all of window.js's setup (discovery
included)** — `nativeWebSocketTransport.ts`'s `NativeTransport` class was originally declared at
module top level: `class NativeTransport extends Transport { ... }`. A class's `extends` clause
evaluates immediately when the class statement itself runs, unlike a reference inside a method
body — and `window.js` (a classic, non-deferred script, so it runs as soon as the parser reaches
it) executes before `legacy-globals-bridge.js` (a deferred `<script type="module">`) has had a
chance to set `window.Transport`. So this threw the moment `window.js` loaded, aborting everything
after it — same failure class as this file's `#broadcast`/`#usegmttime` entries above, just via a
class declaration's `extends` clause instead of a top-level `document.getElementById(...)` call.
`nativeSunapiClient.ts` avoided this by only ever referencing its ambient global
(`SunapiError`) *inside a method body* (`initDevice()`), which only runs later, well after both
deferred scripts finish — `nativeWebSocketTransport.ts` broke that same discipline by putting a
class *declaration* (not just a reference) at module scope. Fixed by moving the class declaration
inside `createNativeTransportFactory()` itself, so `extends Transport` only evaluates when that
function is actually called (from `initSunapiManager()`, long after page load). **Lesson**: when a
value can only safely be referenced after deferred scripts finish, that includes `extends
SomeAmbientGlobal` in a class declaration, not just plain reads of the global — both need to live
inside a function body that only runs later, not at module top level.

**`ffmpegAAC.decoder.js` → `net::ERR_FILE_NOT_FOUND`** — `scripts/build.js`'s vendor-asset copy
step hardcodes the list of `rtsp-over-websocket` files to copy out of `assets/` next to it
(`ffmpeg.js`/`.wasm`, `ffmpegAAC.transcoder.js`/`.wasm`, `minizip-asm.js` — see that function's own
comment on *why* they need to sit next to `assets/`, not inside it). `ffmpegAAC.decoder.js` exists
in the vendored package's own `dist/player/` output but was missing from this hardcoded list — a
stale allowlist that happened not to matter until something actually exercised the AAC decode path
this build. Added to the list. **Lesson**: this hardcoded-list pattern needs re-checking against
`node_modules/@melchi45/rtsp-over-websocket/dist/player/`'s actual file listing after any version
bump of that package, not just assumed to still be complete — `ls` that directory and diff against
the list in `scripts/build.js` when something like this comes up again.

## `socket.ts`: unhandled promise rejection flooding the console on every discovered device

`onDevice()` and `start()` both call `chrome.runtime.sendMessage(id, ...)` (no callback argument)
for each id in `socket.playerExtensionIds` — those are optional companion "player" extensions, so
not being installed is the *normal* case, not an error. Called with no callback, this API returns
a Promise that *rejects asynchronously* when no listener exists ("Could not establish connection.
Receiving end does not exist."). Both call sites wrapped this in a synchronous `try/catch`, which
does nothing for an async rejection — only a synchronous throw. The result: one unhandled
rejection per discovered device per configured player-extension id, logged as `Uncaught (in
promise) Error: ...` — at real-device volume (dozens of devices, repeated broadcasts) this was the
dominant source of console noise, at one point over 1,900 entries, which is itself what made
several of this file's other entries hard to diagnose (the real signal was buried under this).
`displayResult()`, two call sites away in the same file, already had the fix
(`sendResult.catch(function () {})`) — `onDevice()`/`start()` just never got the same treatment.
Fixed by applying the identical pattern to both.

**Lesson**: `try/catch` around a call that returns a Promise only catches a *synchronous* throw
from making that call, never the Promise's own eventual rejection — those need their own
`.catch()` (or `await` inside another try/catch), full stop, regardless of how much surrounding
error handling already exists. Worth checking any other `chrome.runtime.sendMessage(...)` /
`chrome.runtime.sendMessage(id, ...)` call sites the same way if this class of noise shows up
again — `grep -n "sendMessage(" src/shared/scripts/socket.ts src/shared/window.ts
src/chrome-extension/background.ts` to re-audit all of them at once.

## Discovery result "Star Topology" view: `vis.Network` was already bundled, no new dependency

Added a second view (alongside the existing table) for the discovery result list — a node-link
diagram, toggled via `#discovery_view_type` in `window.html`, rendered by
`renderDiscoveryTopology()` in `window.ts`. Two findings worth remembering:

**`vis.Network` needed zero new dependencies.** `package.json`'s `vis` package (the old
monolithic vis@4.x bundle) already ships `Timeline`, `DataSet`, *and* `Network` in one module;
`window.ts` only ever used the first two (`vis.Timeline` for the playback timeline). Since
`window.ts` already does `import * as vis from 'vis'`, Vite already bundles the whole module
regardless of which properties are accessed off it (property access on a wildcard import can't be
tree-shaken) — so `new vis.Network(...)` was reachable immediately, confirmed by the built
`build/shared/window.js` bundle size being unchanged before/after adding the topology code. Worth
checking what a `import * as X from 'pkg'`-style dependency actually contains before assuming a
new visualization/utility need requires a new package — this repo had already paid the bundle-size
cost for the whole `vis` library, just wasn't using all of it.

**No real parent/child device data exists to build a topology from.** SUNAPI UDP discovery
replies are a flat list — each camera/NVR reports itself once, with no field linking an NVR to its
attached camera channels (see `src/sunapi/response.ts`'s `toLegacyDeviceObject()`; the only
NVR-adjacent field, `nMaxChannel`, is a channel *count*, not per-channel identity, and isn't even
forwarded into `window.ts`'s `dataSet` today). So "topology" here is a client-side derived
grouping — hub node per `/24` subnet (`IPAddress`'s first 3 octets), each discovered device as a
leaf under its subnet's hub — not a reflection of actual network wiring. Hub nodes are
deliberately **not** connected to each other, to avoid implying a link that isn't real. If a future
ask wants genuine NVR→channel topology, that needs new data: per-NVR channel enumeration via a
SUNAPI call (the codebase already has a channel-list SUNAPI flow gated behind "Use SUNAPI" in the
Control panel, just not wired into the discovery list/dataSet).

**Follow-up: made grouping generic (`#discovery_topology_group_by`: Name/IP/MAC/Port/Protocol)
and wired the existing search box into the topology view.** Two more findings from that change,
worth keeping alongside the above:

**MAC address wire format confirmed colon-separated, not written down anywhere else in the repo.**
Needed for the new MAC-grouping option's OUI (first-3-octet) extraction. `src/sunapi/protocol.ts`'s
`FIELDS` table sizes `chMAC` at 18 bytes, a null-terminated wire string (`STRING_FIELDS`) — and
`"00:09:18:AB:CD:EF"` is exactly 17 characters plus a null terminator, i.e. the only format that
fits. Confirmed by field-sizing arithmetic, not by observing a real device reply — worth
re-verifying against an actual captured packet if a future change depends on this more critically
than a display-grouping key.

**Search filtering reuses the table's existing row-match predicate as-is, instead of writing a
second matching rule per `groupBy` type.** The ask was: typing a search prefix should show *every*
currently-matching hub at once (e.g. `"192."` spanning several `/24` hubs, or `"P"` while grouped
by Name spanning `"PNM"`/`"PNO"`/`"PND"`), not just the nearest/first one. The table's filter
(`renderDiscoveryTable()`: does any cell in a `dataSet` row contain the search text) already
produces exactly this once reused for the topology's leaf-inclusion test, *because every hub label
is itself derived from a literal substring of its leaves' own field values* — so a leaf-level
substring match automatically keeps every hub that should match, with no per-type prefix-parsing
logic needed on top. `visNetwork.fit()` after `setData()` then bounds the camera to whatever
combination of hubs/leaves survived the filter, one cluster or several, satisfying "filter and
zoom, together" without special-casing either count. Worth remembering as a general pattern: when
a new view needs to "search" the same underlying list a table already searches, check whether the
table's existing predicate already implies the new view's desired behavior before writing a
second, view-specific one.

**Second follow-up (superseded by the third, below — kept for the "don't repeat this" lesson):**
hovering a node looked like it was zooming in/out. First guess was that `vis.Network`'s default
per-node `chosen` behavior grows border width on hover (this old vis@4.20 build has no shipped
`.d.ts`, so guessing instead of reading types was the mistake). "Fixed" by
`options.nodes.chosen = false` plus manually swapping each node's `color` via
`hoverNode`/`blurNode` handlers calling `visNodesDataSet.update({id, color})`. **This made things
worse, not better**: reading the actual source
(`node_modules/vis/dist/vis.js`'s `Node.getFormattingValues()`) afterward showed the default
`chosen: true` hover path only ever swaps `values.color`/`values.borderColor` at *draw time* —
never touches border width, and never touches the `DataSet`. The `DataSet.update()` calls this
"fix" added were themselves a new source of churn: every hover/blur mutated the live `DataSet`,
which is exactly the kind of change that can perturb the physics engine (see third follow-up).
**Lesson**: for a vis-network version with no `.d.ts`, read `node_modules/.../dist/vis.js`
directly before hypothesizing about its default behavior — a wrong guess here didn't just fail to
fix the reported bug, it added a second one.

**Third follow-up, the real fix: the graph visibly "jumping" (nodes suddenly repositioning /
the camera suddenly zooming) was never about hover or click themselves — it was
`visNetwork.fit()` racing physics.** `renderDiscoveryTopology()` used to call `.fit()`
synchronously right after `setData()`, but `stabilization: {iterations: 150}` runs
asynchronously — on a real device count this can still be mid-flight when `.fit()` computes
bounds, especially on a search-triggered re-render (every render starts physics over from
scratch, since it's a brand-new `vis.DataSet` each time). The camera would lock onto the graph's
bounds while barnesHut was still actively moving nodes underneath it; the mismatch surfaced
whenever the canvas next redrew, most easily via a hover or click nudging a redraw, which read as
"hovering/clicking causes the jump" without either interaction actually being the cause. Fixed by
moving `.fit()` **into** the `stabilizationIterationsDone` handler (fires once physics has
actually finished moving nodes for the current data) instead of calling it unconditionally right
after `setData()`, and disabling physics there too (`physics: {enabled: false}`) so there's
nothing left running to drift out from under a settled camera. `stabilization.fit: false` in
`options.physics` stops vis's own built-in auto-fit-on-stabilize from also firing and duplicating/
racing this. Physics re-enables itself on the next `renderDiscoveryTopology()` call
(`options.physics` carries no `enabled: false` of its own, and `setOptions(options)` runs before
`setData()` on every render after the first), so this refires and re-freezes-in-sync after every
search/group-by/new-device update, not just the first render. **Lesson**: when an async layout
engine (physics, in this case) is involved, gate any one-time "now do X" call (fit, snapshot,
whatever) on the engine's own "I'm done" event — never on "I just called setData(), so it must be
ready by now."

**Fourth follow-up: after a search re-render, clicking still occasionally misbehaved (wrong
device selected).** `params.nodes` in vis-network's `click` event is resolved from hit-testing
done at click time against wherever nodes are positioned *then* — if a click lands while the
layout is still mid-stabilization (e.g. right after typing into the search box, before that
render's `stabilizationIterationsDone` has fired), several unrelated nodes can still be bunched
near their shared starting position, so `params.nodes[0]` isn't reliably "the node the user
actually clicked." Fixed by re-querying `visNetwork.getNodeAt(params.pointer.DOM)` inside the
handler — an authoritative, current-position hit-test — instead of trusting `params.nodes[0]`
as-is; `applyDiscoveredDeviceSelection()` only ever runs if that independently confirms a real
node id under the pointer. Confirmed with the user that this must not interfere with dragging (a
node, or the canvas itself to pan) — it doesn't, since drag/pan position updates in vis-network
are handled by the interaction/manipulation module directly from pointer deltas, entirely separate
from both the `click` event and the physics engine `stopSimulation()`/`enabled: false` calls in
the third follow-up above.

**Fifth follow-up, the actual fix: after a search re-render, *every* interaction was wrong —
hover, click, click-and-drag, all of it, not just the specific cases the third/fourth follow-ups
above targeted.** That breadth was the tell that the previous two fixes had been treating symptoms
of the same underlying problem rather than its cause: `renderDiscoveryTopology()` was reusing the
existing `vis.Network` instance across renders (`visNetwork.setOptions(options);
visNetwork.setData(data);` in an `else` branch, only constructing `new vis.Network(...)` the very
first time). Something about repeated `setData()` calls on the same long-lived instance left stale
internal state behind — most likely mouse/canvas coordinate handling, physics, or both, though
this old vis@4.20 build ships no changelog or `.d.ts` to confirm exactly what without a real
browser to instrument. Fixed by calling `visNetwork.destroy()` and setting `visNetwork = null`
before *every* render, then always constructing a fresh `new vis.Network(...)` (with the
`click`/`stabilizationIterationsDone` listeners re-registered each time, since they were
previously only attached once inside the `visNetwork === null` branch) — every render now starts
from the exact same known-good state the very first render always did, eliminating whatever the
stale-state mechanism was rather than continuing to chase individual symptoms of it. **Lesson**:
when several seemingly-different interaction bugs all share one precondition ("only after X"), stop
patching them one at a time — look for what X actually changes structurally (here: reusing one
long-lived widget instance across data updates) before trying a fourth narrower fix.

**Third follow-up (2026-09-01): `ip` grouping now nests hubs `/8`→`/16`→`/24` by real subnet
containment, deliberately breaking the "hub nodes are never linked to each other" rule from the
original entry above — but only for `ip`.** User request: `192.168.214.x` should visually nest
under a `192.168/16` hub, which should nest under a `192/8` hub, not sit as an unlinked flat `/24`
hub the way it always had. The original "never linked" design (see above, and SRS FR-7/PRD's
Non-Goals) was a deliberate call, not an oversight — its rationale was that grouping is a derived
convenience, not real topology, so linking hubs would misleadingly imply a real relationship that
doesn't exist. IP-subnet containment is the one case where that concern doesn't actually apply:
`/24` ⊂ `/16` ⊂ `/8` is a real, computable relationship read directly off the existing `/24` group
key (`"192.168.214"`'s first 1/2/3 dot-segments), not a fabricated cross-group link — so hub-to-hub
edges for *this one grouping* don't undermine the "not real topology" framing everywhere else.
Implemented as `getIpHubChain(key)` (new, both `src/shared/window.ts` and
`src/shared-v2/modules/discovery.ts` — this feature predates `shared-v2` and had to be ported by
hand, not regenerated from a spec, since `docs/star-topology/` has no `shared-v2`-specific section)
expanding a `/24` key into `["a", "a.b", "a.b.c"]`, walked once per device inside
`renderDiscoveryTopology()`, deduped via a new `hubSeen` map keyed by the same `'hub:' + key` id
scheme every hub already used — so a `/16`/`/8` shared by multiple `/24`s (or `/16`s) still gets
exactly one node, not one per device. Also changed hub *color* to cycle by the chain's root (`/8`)
entry rather than the full `/24` key, so a `/16` hub and its `/24` children read as one visual
branch instead of one arbitrary color per `/24` — this was a secondary fix once the hierarchy made
the old per-`/24` coloring look wrong (a `/16` hub with two differently-colored `/24` children no
longer visually reads as "these belong together"). Every other `groupBy` (`name`/`mac`/`port`/
`protocol`) is completely unaffected — they still get the original single unlinked hub per group.
See `docs/star-topology/DESIGN.md`'s "The `ip` grouping's hub hierarchy" section for the full
algorithm write-up.

## "Run discovery automatically" toggle: server-side background loop was fine, client never opened the WS

Reported directly by the user: this toggle works in the Chrome Extension but not via the nodejs
server as a plain web page. Traced by reading both sides of the transport (`docs/architecture.md`'s
IS_EXTENSION split): `server.ts`'s background UDP discovery loop was already correct and running by
default (`setAutoDiscoveryEnabled(AUTO_DISCOVERY_DEFAULT)` at boot, plus a proper "replay
`knownDevices`, then run one round, then keep streaming" sequence on every new `/discover` WS
connection — a deliberate mirror of `background.ts`'s `wisenet-request-known-devices` catch-up for
the extension). The bug was entirely on the **client** side: `toolbar.ts`'s
`applyAutoDiscoverySettingUI()` disabled `#init`/`#disconnect` when the setting was on, but never
actually called `socket.start()` — for the extension this is fine (a real `chrome.runtime` connection
already exists in `background.ts`'s own service worker, independent of whether `window.html` is even
open, and `discovery.ts`'s `chrome.runtime.onMessage` listener picks it up unconditionally), but
outside the extension nothing else opens this page's own `/discover` WebSocket. The net effect: the
toggle defaulting to "on" left the discovery table permanently empty *and* the one button that could
open the connection manually (`#init`) disabled — worse than doing nothing. Fixed by having
`applyAutoDiscoverySettingUI()` call `socket.start()`/`socket.stop()` itself when `!IS_EXTENSION`.

The general lesson: a toggle whose real effect lives in a background *process* (a service worker, a
server) rather than in the toggle's own UI code is easy to half-port when adding a second transport —
the extension case "worked" here because the process (`background.ts`) enforced the setting on its
own regardless of what the toggle's change handler did; the web case had no such independent
enforcer, so the toggle's UI code needed to be the actual enforcement, and wasn't.

## GitHub Pages static demo gets its device list from the extension (FR-1.5/FR-1.6, 2026-12-15)

The Pages build (`pages.yml`, `WISENET_STATIC_DEMO=1`) has no server, so discovery could only come
from the installed extension. Chosen: `chrome.runtime.connect` from the page via
`externally_connectable.matches` plus an origin-checked `onConnectExternal` in `background.ts`, not a
content script (a content script can't receive the service worker's `runtime.sendMessage`
broadcast either, so it would need the same port anyway, plus a `postMessage` hop).

- **Scope was agreed as device list + discovery only.** Camera access from an https:// page still
  hits mixed content / CORS / untrusted certs; the native-host proxy is `connectNative`-only and
  is deliberately not exposed to web pages.
- **The extension id is fixed by `manifest.json`'s `key`**: `ihcdpceodailngfjicepeliafblopphg`
  (SHA-256 of the decoded key, first 32 hex digits mapped 0-f → a-p — recomputed and matched).
  A store build signed with another key would not be found by the page.
- **New results reach the port by wrapping `socket.displayResult` in the service worker.** The
  worker's own `chrome.runtime.sendMessage` broadcast never comes back to itself, and changing
  `socket.ts` (shared with `src/shared/`) wasn't needed.
- **A port's own `disconnect()` doesn't fire its `onDisconnect`**, so Stop Discovery updates the
  banner/buttons itself.
- Verified end to end in Playwright Chromium with an extension copy and `ctx.route()` serving the
  page AS `https://melchi45.github.io` (so `sender.origin` is genuine): 137 devices, Stop/Start,
  and a second origin allowed in the copy's manifest only being refused by the origin check.

## Discovery Use/Clear/Beautify and RTSP Clear (2026-12-16)

Requested directly by the user (window-ui SRS FR-12.10). Non-obvious points:
- **`socket.ts` writes `#result` itself and is shared with `src/shared/`**, so Use/Beautify could not
  just gate an existing page function. `debugPanels.ts`'s `installDiscoveryLogHooks()` replaces the
  page's `socket.logStatus` and wraps `socket.displayResult`: during the original call `#result`'s
  `id` is moved away, so the original hits its own "no `#result`" early return (no write, no
  `discover`); the wrapper then reads the device back from `socket.knownDevices[data.chIP]`, appends
  it itself and dispatches `discover` itself — always, so the table fills even with Use off.
- **Side effect worth knowing:** every `#result` line now reaches `appendLogPanelLine()`, so the
  `discover`-event badge count in `logDock.ts` was removed (it would double count), and the old
  textarea-search/log-archive "`#result` is never synced/archived" gaps are closed.
- **Header buttons can eat a summary click.** At the test viewport the RTSP tab is just "RTSP" +
  Clear, and Playwright's summary click lands on Clear (which deliberately does not toggle). Tests
  open that tab by `.disclosure-title`.

## Local WebSocket discovery server in the native host (2026-12-23)

Asked whether discovery results should go over a WebSocket server instead of `externally_connectable`.
Decision (with the user): **in parallel, not instead** -- `externally_connectable` is enforced by Chrome,
a localhost socket is reachable by every page the user visits. Spec: `docs/local-ws-discovery-server/`.

- **Server lives in the native host**, not the service worker: MV3 can't listen, and the host already
  has every parsed device first. Kept in `wisenet-udp-host.ts` itself so `scripts/build.js`'s
  single-file host copy needed no change.
- **`socket.ts` untouched.** It registers `socket.onHostMessage`/`onHostDisconnect` on the port inside
  `start()` by property lookup, so `background.ts` replaces them right after `importScripts()`.
  `start` is wrapped to apply the setting only on a NEW host connection (`start()` on a connected
  host re-broadcasts; restarting the server there would drop clients). `stop` needs its own hook:
  a port's own `disconnect()` fires no `onDisconnect` on that side.
- **Setting in `chrome.storage.local`, not the dashboard's `localStorage`** -- the service worker acts
  on it and has no `localStorage`. Status in `chrome.storage.session` (describes the running host).
- **Origin present -> allowlist; absent -> token.** Browsers can't forge `Origin` on WebSocket; local
  processes aren't the threat (they can broadcast UDP themselves) but still need a token so the port
  isn't an anonymous LAN-recon endpoint. Empty token fails closed. `Host` must be loopback (DNS
  rebinding).
- **Chrome + Edge both running** -> second host gets `EADDRINUSE`, reported in the ⚙️ status line; no
  hand-off when the first exits.
- Unit tests drive discovery against `127.0.0.1` with a fake camera answering a real
  `DEF_RES_SCAN_EXT` packet (`tests/unit/native-host-discovery-server.test.js`).
- Open: Chrome Local Network Access behavior for a public `https://` page -> `ws://127.0.0.1` is
  unverified, which is why the GitHub Pages demo does not fall back to this server yet.

## "Waiting for the native host" on a live Canary: half-deleted dist + a Windows port block (2026-12-23)

After PR #39 shipped, the user's Edge Canary showed the ⚙️ Local WebSocket discovery server stuck on
"Waiting for the native host" with 47711 closed. Two separate environment problems, no code bug -- a
temp-profile Canary with the same `dist` (Playwright, `--load-extension`) reached `running` in every
order tried (enable after start, after 90 s idle, via the UI, enabled before an extension reload):

- **Half-deleted `dist/chrome-extension/`.** Another `npm run build` ran while Canary had the
  extension loaded; its clean step failed partway (the known `native-host/` lock, see CLAUDE.md), and
  only `background.js` plus an empty `native-host/` were left. The `.bat` then had no
  `wisenet-udp-host.js` to run, so the host died at once and background reported it gone. A first
  guess that Canary was running a *cached* old service worker (from `Service Worker/ScriptCache`) was
  wrong: those cache files never changed across a reload, so extension service workers don't run from
  there.
- **Windows reserved 44620-48715** (a 4096-port block, 47711 inside it): every process got
  `EADDRINUSE` there, even outside Claude Code's sandbox, with nothing in `netstat` or
  `netsh interface ipv4 show excludedportrange`. 47711 had bound fine an hour earlier. The owner was
  not identified (no admin). Use a port outside the block; `tools/static-demo-ws-check/check.js` uses
  39788 for this reason.
- Useful facts from the hunt: remote debugging (`--remote-debugging-port`) is ignored for Edge
  Canary's default profile; a copied profile in another folder does not load the unpacked extension
  (`ERR_BLOCKED_BY_CLIENT`); a launched temp-profile Canary with `--load-extension` plus
  `--disable-features=DisableLoadExtensionCommandLineSwitch` does, with the same id (manifest `key`),
  so the registered native host is used.

## GitHub Pages demo: local WebSocket fallback (2026-12-23)

window-ui FR-1.7, requested directly by the user after finding the Pages page never used the new
server (it was a Non-goal of PR #39). `extensionBridge.ts` keeps its two exported functions and now
picks the source (`?transport=auto|extension|ws`, auto = extension first, WS on failure);
`localWsBridge.ts` converts the server's raw device to the same 7-field summary `socket.ts`'s
`displayResult()` builds, so the table/`#result` code is untouched. No automated suite runs the
static-demo build, so `tools/static-demo-ws-check/check.js` drives it end to end (served on
`http://localhost`). The real `https://` Pages origin and Chrome's Local Network Access behavior for it
are still unverified (TC-LDS-17).

## Opening the window at browser startup: onStartup is not enough (2026-12-23)

window-ui FR-12.12 ("Open this window when the browser starts", ⚙️ Settings, `chrome.storage.local`
`openWindowOnStartup`). Checked in Edge Canary:

- An unpacked extension loaded with `--load-extension` gets `onInstalled` reason `install` on every
  browser start and never `chrome.runtime.onStartup`. A persisted "Load unpacked" install should get
  `onStartup`, but that path could not be automated here. So `background.ts` decides on "first run of
  the service worker in this browser session" (`chrome.storage.session['startupWindowHandled']`), with
  `onStartup` still registered to wake the worker, and only `onInstalled` reason `update` (reload, new
  version) suppressing the window. `install` needs no suppression: a real first install has no stored
  setting, so the option is off.
- A reused test profile kept running an older cached `background.js` even after `dist/` changed, so
  the first diagnostics "showed" no event at all. Test service-worker changes on a fresh profile, and
  check the running worker's code (e.g. `typeof someNewFunction`) before trusting a result.
- `chrome.windows.create()` refuses `state: 'minimized'` with `width`/`height`; create, then
  `chrome.windows.update(id, {state: 'minimized'})` -- verified to give a minimized popup.

## GitHub Pages demo could not reach a camera: two browser gates, not CORS (2026-12-24)

Reported as `strict-origin-when-cross-origin` on `https://<camera>/stw-cgi/attributes.cgi`. That is only the
Referrer-Policy DevTools shows for the request, not the error. window-ui FR-4.12.6 (certificate button + ⚙️
"Camera certificate" section) came out of it.

- **CORS was never the problem.** The camera (TNM-C2712TDR) answers `Access-Control-Allow-Origin:
  https://melchi45.github.io` with credentials and exposes `WWW-Authenticate` (checked with curl, Origin set).
- **Gate 1, certificate:** `net::ERR_CERT_COMMON_NAME_INVALID` (self-signed, not issued for the IP).
- **Gate 2, Local Network Access:** a public https:// origin requesting 192.168.x.x is held until the user allows
  "access devices on your local network" (`navigator.permissions.query({name:'local-network-access'})` →
  `prompt`). With the certificate ignored but LNA not granted, the player's XHR came back `canceled`
  (`net::ERR_ABORTED`) and the card said "Camera not reachable" — the same text as a rejected certificate, so it
  looked like the certificate step "didn't work". With `ctx.grantPermissions(['local-network-access'])` too, SUNAPI
  connected and live video played.
- **Playwright's `page.on('console')` showed neither cause.** Use a CDP session (`Network.loadingFailed`,
  `Log.entryAdded`) and a direct `fetch` from the page per variant, with a per-case timeout: an LNA-held request
  never settles on its own in a headed test browser.
- The player's `SunapiClient` sends `XClient: XMLHttpRequest`, which the camera's `Access-Control-Allow-Headers`
  does not list; it was not the blocker (the chain succeeded with it once LNA was granted). Don't "fix" it as the
  cause of this report.
- Reproduce the Pages origin locally: build with `WISENET_STATIC_DEMO=1 npm run build:shared-v2`, copy
  `dist/nodejs/examples/public/` aside, rebuild without the variable, and serve the copy through
  `ctx.route('https://melchi45.github.io/wisenet-camera-discovery/**')` in a headed Edge Canary.

## Discovery export, `wisenet-discover` and package types (2026-12-24)

ROADMAP F2, F34, D4, M7. Not obvious from the code:

- **The raw device object carries `chPassword`** (`toLegacyDeviceObject()`). `cli.ts` prints a fixed
  field list for that reason; don't switch it to dumping the object.
- **A discovery reply has no firmware version.** `version` is the `NVERSION` bit mask, although
  `src/nodejs/README.md` called it the firmware version until now. Firmware needs SUNAPI (F4).
- **Device names are untrusted input**: anything on the LAN can answer. `csvCell()` neutralizes
  spreadsheet formulas and the CLI table strips control characters.
- **The `.d.ts` files are hand-written** (`src/nodejs/types/`): the sources use `module.exports`, for which
  `tsc` emits no usable declarations. `nodejs-package-api.test.js` fails when an export has no type.
- **No `exports` map**: it would block the deep imports users were told to use (`/udpDiscovery`, `/sunapi/*`).
- **Dependabot can't read Actions secrets.** Without `GH_PACKAGES_TOKEN` under the Dependabot secrets, both
  its npm updates and `npm ci` in CI on its pull requests fail.

## Discovery checks, event history, shortcuts (2026-12-25)

ROADMAP F3, F28, F20, M5; window-ui SRS FR-2.12, FR-12.13, FR-6.16.

- **The page never learns when a discovery round ends** on the native host, so new/missing devices are
  judged against the previous page session, not the previous round.
- **`knownDevices` is keyed by IP**, so of two devices sharing an IP a late-opened extension window is only
  sent one. The conflict badge then appears with the next round, not at once.
- **`onmeta()` used `evt.currentTarget`**, which the player package never sets: the event edge tracker's
  per-player scope was always empty. It uses `evt.target` now.

## Other subnet, saved devices, bookmarks (2026-12-25)

ROADMAP F3, F19, F30; window-ui SRS FR-2.12, FR-2.13, FR-7.11.

- **`outsideSubnet` is a yes/no per device, not a message with the PC's addresses**: device results also go
  to external players and to the web demo page, which have no business knowing them.
- **An installed extension needs its files updated together**: an old native host simply sends no
  `outsideSubnet`, and no badge appears.

## The release zip had no `ws`: the installed native host never started (2026-12-27)

`wisenet-udp-host.ts` has required `ws` since 2026-08-26, but nothing put it in the zip. Installed from a release,
the host died with `Cannot find module 'ws'` and discovery found nothing. Checked on the v1.3.5 zip.

- **Why nobody saw it**: `dist/chrome-extension/` is inside the repository, and Node.js looks for
  `node_modules` in every parent folder. Developer PCs and CI always found the repository's own copy.
- **Fix**: `bundleNativeHost()` in `scripts/build.js` makes one file with esbuild.
- **Guard**: `tests/native-host/` copies the built extension to a temporary folder and runs it there. Test
  anything that ships from outside the repository.
- The npm package's example server also needs `ws`, on purpose: `src/nodejs/README.md` tells people to
  install it.

## The native host as one executable (2026-12-28)

ROADMAP D1. `scripts/build-native-host-exe.js` puts the bundled host into a copy of the Node.js that runs the
script (single executable application, `postject`).

- **node.exe's signature is removed first.** Injecting breaks it, and a broken signature looks like tampering.
- **`--parent-window=0`**: Chrome passes it on Windows. A single executable takes no Node.js options from its
  arguments, so it reaches the host as an ordinary argument. The install test passes it.
- **A separate zip**, because the executable adds about 40 MB to a 3 MB download. The release job runs before it
  and does not depend on it.
- **Not on macOS**: a changed binary must be signed again to run there.
- `npm run build` deletes the executable. A PC that registered it needs `install-host` again after that.

## Install scripts: default ID, .cmd files, errors that stop (2026-12-28)

- The extension ID is fixed by `manifest.json`'s `key`, so the scripts have it as their default. The install test
  computes it from the built manifest, so a changed `key` fails there.
- `install-host.cmd` exists because Windows opens a double-clicked `.ps1` in an editor. Started from inside a
  zip, Explorer extracts only that one file, hence its check for the `.ps1`. `.gitattributes` keeps CRLF.
- PowerShell goes on after most errors and still exits with 0: `$ErrorActionPreference = 'Stop'`.

## Installation report: what it leaves out (2026-12-28)

ROADMAP F15, SRS FR-2.14. The discovery reply has no model or firmware, so the report has them only for devices
connected in this page (`rememberDeviceDetails()`), matched by MAC: after a DHCP change the IP may be another
device. HTML rather than a PDF library: the browser prints it to PDF, and every language's font works.
The snapshot came later, see "Snapshots in the installation report".

## Batch device check: why it has its own host client (2026-12-28)

ROADMAP F4, SRS FR-2.15.

- `NativeSunapiClient` logs every answer, shares its host process (ROADMAP M9) and is bound to one device. The answer to
  `system.cgi?msubmenu=storageinfo` has `NASConfig` with `NASUserID` and `NASPassword`, so it must not be logged.
- Devices lock an account after failed logins (490). So the first request goes alone, nothing is retried, and locked
  devices are not kept selected.
- `recording.cgi?msubmenu=storage` has only the switches (overwrite, auto delete); free space is in `storageinfo`.
  `general` is the recording **setup**: no call read here says that a device is recording now.
- The answer shapes are from one camera (TNM-C2712TDR). Items another model answers differently show "Not available".
- `device-check.spec.ts` runs the page as the extension with a stand-in `chrome` (`connectNative` makes
  `IS_EXTENSION` true), so such features can be tested on every OS, not only in `tests/extension/`.

## Security checks: only what a device tells (2026-12-29)

ROADMAP F26, SRS FR-2.12 and FR-2.14. The extended discovery reply has `no_password` (1 means none is set) and
the web page's scheme; nothing used the first one. Not checked on a real factory-new camera yet.

- **No default password is tried.** A failed login counts towards the device's account lock, and signing in with
  a guessed password is not a check. `no_password` answers the question without a login.
- `NoPassword`/`UnencryptedWeb` are left out for base replies (nMode 11). `false` would claim something the device
  never said.
- They reach the web demo page and every other user of `socket.knownDevices`, like the rest of the result.

## Network test: TCP connect in the native host (2026-12-29)

ROADMAP F25, SRS FR-2.16.

- **In the host, not the page**: a page can't tell a closed port from a silent one, and `fetch` can't try RTSP.
- **TCP connect instead of ping**: ICMP needs administrator rights or parsing the output of `ping`, and many
  networks block it. The ports are what the installer needs to know anyway.
- **Middle of three connection times**: the first one includes ARP.
- **Windows** repeats a refused connection for about 2 s before it reports it, so the timeout is 3 s.
- **Old host**: its answer to a new command is `error: unknown command` without a `requestId`. `NativeHttp` then
  fails everything that waits. Any further new command gets the same handling through `OldHostError`.

## Webhook for added and gone devices (2026-12-29)

ROADMAP F33, `src/nodejs/deviceChanges.ts` and `webhook.ts`, used by `examples/server.ts`.

- **`WEBHOOK_URL` comes from the environment only.** `/settings` has no login; an address set there would let anyone on the
  network make the server send requests to any host it can reach.
- **One silent round means nothing**: answers are single UDP packets. Three rounds in a row mean "gone", and the first three
  after a start report nothing; with one, a lost packet at the start became "added" in the next round.
- **Answers to every round count**, also those of a page's WebSocket round. Several sockets share port 7711 and a unicast
  answer reaches only one, so the background round can miss a device because a page asked at the same time.
- **A failed round doesn't count as silent**, or unplugging the server's own cable would report every camera as gone.
- Logs name the receiver's origin only: webhook paths often are the secret.

## MCP server: a second process, and two protocol generations (2026-12-29)

ROADMAP F37, `src/nodejs/mcpServer.ts` and `mcpDevices.ts`; the native host starts it with `--mcp`.

- **The extension's host cannot be the MCP server itself**: the browser owns its stdin/stdout. The AI app starts a second
  process, which asks the first one over the local WebSocket server.
- **Never both on UDP port 7711 when it can be avoided**: with `reuseAddr` a unicast answer reaches only one socket. That is why
  the local server is asked first, and why a result from an own broadcast has a `note`.
- **Written without the MCP SDK**: three tools need about 200 lines, the npm package stays without dependencies and the host
  stays one small file. Checked by hand against the official clients `@modelcontextprotocol/sdk` 1.32.3 and
  `@modelcontextprotocol/client` 2.6.0 (default, `auto` and pinned 2026-07-28).
- **MCP 2026-07-28 has no `initialize`**: each request carries its version in `_meta`. Most apps still use the handshake of
  2025-11-25 and earlier, so both are answered, told apart per request by that `_meta` key.
- **The local server does not say when its replay of known devices is done.** It answers an unknown request with an error after
  the replay, so the client sends `{"type":"end-of-list"}` and takes the error as the end.
- **Device names are untrusted text in front of an AI model**: control characters out, 200 characters at most, only in data
  fields, and no tool that changes anything.
- **`claude mcp add … -- node … --mcp` fails in PowerShell** (`unknown option '--mcp'`): npm's `claude.ps1` never gets a plain `--`.
  Quoted, `'--'`, it works in PowerShell 7, Windows PowerShell and bash; `cmd` needs it without quotes. In double quotes,
  `"--"`, it works in all of them, so ⚙️ copies that (`buildClaudeCommand()`).

## Snapshots in the installation report (2026-12-29)

ROADMAP F15, window-ui SRS FR-2.14 and FR-2.15, native-https-proxy SRS FR-11.

- **The host turned every body into UTF-8 text**, which destroys a JPEG without an error. An older host still does, so the page
  goes by `bodyEncoding` in the answer, not by the bytes.
- **Chrome ends a native host connection on a message over 1 MB**, and that would fail every other request on it too. A picture of
  a 4K camera in base64 can be larger, hence the parts.
- **Drawn again at 480 px instead of passed on**: the report has one picture per device in one file. It also means that only bytes
  the browser accepts as a picture get into the report.
- Off at first: the report is given to others, and a picture shows the site.

## Changed devices over MCP: which answers count (2026-12-29)

ROADMAP F39, `src/nodejs/deviceChanges.ts`, `mcpWatch.ts` and `mcpEvents.ts`.

- **The extension's local server first repeats every device it ever knew**, also under old addresses. Fed to the comparison, a camera
  with a new IP address would change back and forth each round and never be gone. `McpDevices.scan()` therefore drops everything
  before the server's `sent`. Without a `sent` (its 2-second limit) the round counts as failed, not as silence.
- **Answers are kept by IP and MAC address, not by IP alone**: with two cameras on one address, one of them would look gone in every
  round, and `find_problems` could not see the conflict.
- **A plain answer has another name and no HTTPS port for the same device** than an extended one. Those fields are compared only
  between answers of the same kind.
- **The MAC address is the identity**: no discovery answer has a serial number.
- **The watch is in the MCP process, not in the extension's host**: it needs no new command there, and works with the browser closed.
- **Events are SEP-3415 only for clients of MCP 2026-07-28.** `events/stream` has no reply until it is cancelled. Checked with the official
  `@modelcontextprotocol/client` 2.6 (`ext/events`), push and poll.

## MCP over HTTP in the browser's host (2026-12-29)

ROADMAP F37 (MCP-1), `src/chrome-extension/native-host/mcpHttp.ts`, spec in `docs/local-ws-discovery-server/SRS.md` FR-7.

- **It has its own device source, not `McpDevices`**: that one would connect to its own process, or open a second socket on UDP port 7711 and
  take answers from the first.
- **One `createMcpHandler()` per request**: JSON-RPC ids are only unique per client, and HTTP has no client identity without sessions.
- **The stdio handler ignores an empty line**, which over HTTP would have been a 202 for an empty body. Broken JSON is answered before it.
- **`httpServer.close()` does not end open requests.** `closeAllConnections()` does, so an old token stops at once. It leaves WebSockets alone; those
  still get their 1001.
- Checked with `@modelcontextprotocol/sdk` 1.32.3, `@modelcontextprotocol/client` 2.6.0 (default, `auto`, pinned 2026-07-28, events by push) and
  Claude Code (`claude mcp get`: Connected).

## Token file: found by the MCP server itself (2026-12-29)

ROADMAP F37, local-ws-discovery-server SRS FR-6, `src/nodejs/localServerFile.ts`.

- **The MCP server cannot make a token**: it is what the extension's server accepts. So the host leaves port and token in a user file.
- **Read before each use, not at the start**: an AI app starts the MCP server once per session, often before the browser.
- **Removed only by the host that wrote it.** Chrome and Edge each have a host, and the second one must not take away the first one's file.
- **Tests that start the local server or an MCP server need `tests/unit/temp-home.js`.** Otherwise they replace the developer's own
  file, or find the developer's running extension and its cameras.
- ⚙️ **Copy** leaves the token out only when the host says that it wrote the file (`mcp.tokenFile`). The copied command starts that same
  program, so it is new enough to read it.

## Devices of the last run: how another network is told (2026-12-30)

ROADMAP F39, `src/nodejs/lastDevices.ts`, `DeviceChanges.restore()`.

- **A laptop in another network would report every camera as gone and every other as new.** The subnet does not tell: many networks are
  `192.168.1.0/24`, and VPN or Docker adapters come and go. So the devices decide: until one of the last run answers, new ones wait, and when
  none did in the first three rounds, nothing is told.
- The price: with a single camera that is gone, nothing is told either.
- An empty round is never written, or one failed start would lose the list.

## Shared native host: say wsClose, and only open() starts a process (2026-12-30)

ROADMAP M9, `src/common/scripts/sharedNativeHost.ts`, `docs/native-https-proxy/DESIGN.md` "Shared host processes".

- **Ending the process used to be the way to end a connection.** A stream that timed out only dropped its port. With a shared process that
  would leave the camera sending video to nobody, so every way out of `NativeWebSocketLike` sends `wsClose`.
- **`NativeHttp` must not join**: Stop in "Check devices" ends the requests in progress by ending the process.
- **One host message over 1 MB ends the whole process**, in Chrome, without an error in the host. Harmless with one camera per process; now
  `sendMessage()` refuses it for that id.

## Snapshots for AI apps: why the AI app cannot take one (2026-12-30)

ROADMAP F37 (MCP-7), `src/nodejs/deviceSnapshots.ts`, SRS FR-12.16.

- **A live snapshot tool would need a login**, so the MCP server would have to reach the saved accounts. An AI app, or a text that it read,
  could then look through any camera. So a person takes the picture in Check devices, and the server only hands it out.
- **Two steps, on purpose.** Pictures leave the computer, and Snapshot is also ticked for the installation report. With the setting alone,
  each report would share its pictures. "For AI apps" is therefore never ticked by itself.
- One file per device, and one message per picture: a native message to the host has a size limit, and one file for hundreds of pictures
  would be rewritten for each.

## Two change watches in step (2026-12-30)

ROADMAP M10, #137. The notification watch and the MCP server's both make rounds of 5 seconds and then pause for 60. The host refuses a second
broadcast within 2 seconds, and a refused round paused for 60 seconds too, so the two met again every 65 seconds.

- **`untilSent()` asks again 2.5 seconds after the round**, more than the limit and not a multiple of a round: asking again at once would meet the
  other watch's next learning round. With both started together, learning took 26 seconds instead of 208.
- **The answers to the other's broadcast are not used**: they can have come before this one listens, and a missing device counts towards "gone".

## Packets with another layout on the discovery port (2026-12-30)

#143, `UdpResponse.parse()`. Now and then a device sends packets whose fields are 5 bytes later than in a scan reply. Each one became a device
with the IP address `4A` and a MAC address that differed every time, so the change watch told "added" and "gone" without end. In the
discovery list it is easy to miss: that has one row per IP address, so all of them are one row.

- **The addresses decide, not the length or the mode.** The packets were not captured, so their mode and length are not known.
- **An empty or all-zero MAC address stays allowed**: `DeviceChanges` tells such a device by its IP address.

## Silent devices: which rounds count (2026-12-30)

#146, `McpWatch`. `list_changes` searches again when it is asked, and that round counted towards the three silent ones, so asking every 15 seconds
made a device "gone" after 45 seconds instead of 3 minutes.

- **Only the regular rounds count silence; an answer to any round counts.** When a regular round joins one that is running, that one is regular.
- **Measured with 111 devices, 40 searches in 10 minutes**: 103 missed at most one. Five missed 24 to 33: the end of a burst of about 30 answers that
  one machine sends within milliseconds. `setRecvBufferSize()` with 4 MB instead of 64 KB did not help, so do not try it again.
- **Those five can still flap** in the notifications, with one search a minute. More than three rounds would help little (up to 8 silent
  searches in a row) and would tell about every real failure later.

## Other ONVIF devices: why not in the discovery list (2026-12-31)

ROADMAP F8, `src/nodejs/onvifDiscovery.ts`, SRS FR-2.19. The first plan was one list with a mark.

- **The discovery list signs in.** Check devices, the tour, the multi-camera view and Connect send the typed or saved account to every listed
  address. A camera of another vendor would get the Wisenet password's digest, and each new action would need the same exception.
- **The address of the answer's sender counts, not `XAddrs`.** Any program on the network can answer; its text must not choose where a link goes.
- One socket per network of the PC: the system sends a multicast to one network only, and a PC on site often has two.
- Tests use the real multicast address. It loops back on the PC's own networks, so a fake camera on the same PC hears it.

## IP range search: a login demand is not proof (2026-12-31)

ROADMAP F8, `src/shared-v2/modules/ipRange.ts`, SRS FR-2.20.

- **No SUNAPI answer without a login says "Wisenet".** A 401 with Digest at `/stw-cgi/system.cgi` is what every camera sends, but a device that
  guards all its paths sends it too. So nothing is ticked by itself: the list's other actions would send the Wisenet account's digest there.
- **HTTP is asked first, and a redirect counts as no answer**: a camera with HTTPS only redirects, and port 443 is asked next.
- **The limit is a /16 at the owner's request** (first 256). It keeps a typing error like `10.0.0.1`-`11.0.0.1` from asking millions.
- The progress line changes at most twice a second: it is a live region, and a /16 has 65536 answers.

## Other ONVIF devices: now drawn in the discovery list (2026-12-31)

The owner asked for one list. The reason for two (above) still holds, so only the drawing changed.

- **`state.dataSet` still has Wisenet cameras only.** `shownRows()` adds the others for the table, Star Topology and the CSV; every function that
  signs in takes `visibleRows()` or `state.dataSet`. A new function is safe by default, instead of needing an exception.
- **Each device answers once a minute, and drawing the table again drops the selected row.** So only a new or changed answer draws it.

## NVR: Play did nothing, and `playType` is empty at first (2026-12-31)

ROADMAP F16, window-ui SRS FR-2.23, FR-6.1, TC-141.

- **The discovery tells what a device is**: `nModelType` / `modelType`, 3 is a recorder (`DEVICE_TYPE` in `src/sunapi/protocol.ts`); the page has it as `data.Model`, which is not a model. Overlooked at first, when only the name was used.
- `play()` did nothing for Device Type NVR, while the multi-camera view played one. Live now goes to the player for both.
- The player's `playType` is `null` until someone sets it, and that means Live. Compare with `PLAYBACK`, never with "not `LIVE`".
- No real recorder was asked. The player's NVR address has a query (`/LiveChannel/0/media.smp?device=nvr&…`); if a recorder refuses it, look there first (the player's `generateRTSPURL()`).

## Outages: what silence means (2027-01-01)

A device that does not answer a search is not always down. `outageLog.ts` (F48) therefore counts an outage only after three missed searches, and only while at least one device of the same network answered. When all are
silent, the PC lost its network or was carried elsewhere, and that time is not watched. Without this rule a laptop that goes home in the evening gives an outage of every camera each night. The cost: when a site has one
camera, or the switch of all cameras fails, no outage is counted; the watched time is shorter instead, which the dialog shows.
