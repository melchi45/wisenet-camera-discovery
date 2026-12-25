# Project memory

A log of non-obvious decisions and history for this repo — things that aren't visible just from
reading the code, kept here so future contributors (human or AI) don't have to rediscover them.

## jQuery + DataTables removal from window.ts

`window.ts` (the Chrome extension's main UI) originally loaded jQuery, DataTables, vis.js,
moment, and moment-timezone as separate `<script>` tags and used jQuery throughout (~563 call
sites). Removed entirely — vanilla DOM APIs everywhere, and a small purpose-built table
(search/sort/scroll/selection/dedup-add) in place of DataTables (DataTables itself required
jQuery).

Migration approach: a Node.js script did a two-pass regex conversion (id-based selectors →
`document.getElementById()`, then per-method-shape rewrites — `.val()`→`.value`,
`.attr()`→property assignment, `.on()`→`addEventListener`, etc.), applied to a scratch copy
first and diff-reviewed before touching the real file. The remaining irregular call sites (about
75 of ~940 total) were fixed by hand, using `tsc`'s shrinking error count as the checklist — each
`TS2339` pinpointed exactly one leftover jQuery-shaped call.

**Why bulk-regex first rather than one giant manual rewrite**: 563 sites across a 3,000-line file
would be unreviewable as a single diff and easy to introduce a silent behavior change in. The
regex pass handled the ~85% that followed a small number of mechanical patterns exactly; the
long tail of inline functions, multi-statement chains, and `$(this)` contexts needed human
judgment anyway.

## The `#broadcast`/`#usegmttime` cascading-failure bug

After the jQuery removal above, a user report ("selecting a discovered camera doesn't populate
the control panel; Play/Use SUNAPI/Light Mode don't work either") turned out to have one root
cause: `window.html` never had an element with `id="broadcast"` or `id="usegmttime"` (both
pre-existing, dating to the original migration commit — verified via `git log -p`). jQuery's
`$("#missing-id").click(fn)` is a silent no-op on an empty selection; the vanilla
`document.getElementById("broadcast").addEventListener(...)` throws `TypeError: Cannot read
properties of null` instead.

That throw happened at the very top of the first `DOMContentLoaded` handler — a synchronous
exception there aborted the *entire* handler, so none of the code after it ever ran: the
`<option>` never got appended to the dynamically-created player-list `<select>`, none of the
`rtsp-over-websocket` forEach loop's listener registrations happened (Play/Use SUNAPI/Light Mode
buttons), and `selected_player_id` stayed `null` forever, making `getSelectedPlayer()` always
return `null`. The discovery-table row-click handler then threw on its own first
`getSelectedPlayer().isplay` access, before ever reaching the code that fills in the hostname/
port fields.

**Fix**: wrapped both call sites in `document.getElementById(id) !== null` guards, restoring the
original silent-no-op behavior rather than deciding whether a Broadcast button or a
`usegmttime` field should actually exist (that's a separate, pre-existing product question, not
something this fix should relitigate).

**How this was actually diagnosed** (no real browser available in the sandbox that found it):
diffed every `getElementById("...")` argument in `window.ts` against every `id="..."` in
`window.html` to find genuinely-missing IDs, then ran the compiled `window.js` inside `jsdom`
(with `chrome`/`socket`/`moment`/`vis` stubbed) to get a real stack trace pointing at the exact
line. This diff-and-execute approach is worth repeating for any future "everything broke at
once" report in a jQuery-to-vanilla migration — jQuery's safety net makes missing elements
invisible until removed.

## Vite bundling: `this`-binding breaks under real ES modules

Introducing Vite to bundle `window.ts` (+ `vis`/`moment`/`moment-timezone`, replacing separate
`<script>` tags) required switching from a classic script compile (`module: "none"`) to a real
ES module (`module: "ESNext"`). One function, `initSunapiManager` (a top-level arrow function),
used `this.device.xxx` throughout — under the old classic-script compile, top-level `this` was
`window`, and `window.device` happened to be the exact same object as the file's own top-level
`var device = {...}` (classic-script top-level `var`s become `window` properties). Under real ES
module semantics, top-level `this` is `undefined`, so `this.device` would throw at runtime.
Fixed by referencing the module-scoped `device` variable directly (already in scope via
closure) — the faithful equivalent, not a behavior change, but a real bug that only a working
build (not `tsc --noEmit`, which doesn't care about `this`'s runtime value) would have caught.

Also found by the same migration: literal `window.addDiscoveredDeviceRow`-style expectations —
anything relying on classic-script global leakage (a function becoming a `window.*` property
just by being declared at top level) silently stops working once Vite wraps everything in an
IIFE closure. Audited for this: the only genuine case was one dynamically-created `<select>`'s
inline `onchange="on_player_select()"` HTML attribute string, converted to a real
`addEventListener('change', on_player_select)` call instead of trying to re-expose the function
globally.

## `@melchi45/rtsp-over-websocket` stays un-bundled

Deliberately kept as a separate `<script type="module">` tag rather than folded into the Vite
bundle above. The sibling `rtsp-over-websocket` repo's own `vite.config.ts` has a documented,
previously-shipped bug: Vite's default handling of asset references inside Worker chunks
base64-inlines them as `data:` URLs regardless of `assetsInlineLimit`, which this extension's
`script-src 'self' 'wasm-unsafe-eval'` CSP rejects outright. Re-bundling the already-built ESM
output risks Vite re-analyzing and re-triggering the exact same inlining, for a purely cosmetic
"one fewer script tag" win — not worth the risk.

## `src/shared/`: one `window.html`/`window.ts` for both the extension and the nodejs example

The nodejs package's example server (`src/nodejs/examples/`) originally had its own 102-line
throwaway static page. Deleted, and replaced with the same `window.html`/`window.ts` the Chrome
extension uses (`src/shared/`, copied into both `dist/` outputs at build time) — see
[docs/architecture.md](docs/architecture.md) for the full design.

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

## `#usegmttime` cascading-failure bug, second occurrence: `updateTimeline()`

A second, previously-unfound instance of the same failure class as this file's
`#broadcast`/`#usegmttime` entry above: `updateTimeline()` (drives the recording timeline view)
called `document.querySelector('select[id="usegmttime"]').value` five times, unguarded, inside
its `if(!document.getElementById("use_gmt").checked)` branch. `#usegmttime` has never had a
corresponding element in `window.html` — same dead reference `on_player_select()` already guards
elsewhere — so this threw `TypeError: Cannot read properties of null (reading 'value')` on every
call where "Use timezone" was left unchecked (the common/default case).

**Why this one was harder to spot than the original**: the throw happens *after*
`visTimeline.setItems(items)` (so the timeline still renders and looks fine) but *before*
`visTimeline.on("click"/"select", ...)` are reached — so the visible symptom was "timeline draws
correctly, but clicking an entry does nothing at all," not an obvious crash. The exception then
propagated up through `updateTimeline()`'s caller (`search_oneday_timeline()`'s `.then()`
callback) and surfaced as a *rejected* promise, logged by the existing `.catch()` as `"getTimeline
error: {}"` — an empty object, because `fastJsonStringfy()` (a thin `JSON.stringify()` wrapper) is
useless on real `Error`/`DOMException` instances: V8 defines `.message`/`.name`/`.stack` as
non-enumerable, so `JSON.stringify(realError)` reliably yields `"{}"` regardless of what the error
actually is. That made an unrelated-looking "SUNAPI request failed" message the only visible trace
of what was actually a plain null-reference bug several layers away. Added `errorDetails()` (uses
`JSON.stringify(error, Object.getOwnPropertyNames(error))`) alongside `fastJsonStringfy()` for
future catch blocks that need to show what an Error-like value actually contains.

**Lesson for this codebase specifically**: a `document.getElementById("usegmttime") !== null`-style
guard at one call site does not mean every call site referencing that same dead id is safe — worth
grepping for `usegmttime` (and `broadcast`) repo-wide after any future window.ts change, not just
trusting that the original audit caught every occurrence.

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

## Three small copy-paste/wiring bugs in the playback controls, found in one pass

Not one bug with a deep root cause like the entries above — three unrelated, shallow ones that
happened to surface together while chasing a "Playback video doesn't play" report, worth
recording together since they're the kind of thing a quick `grep` for the pattern elsewhere would
have caught sooner:

- **`onchangeendtime()` read `#start_time`, not `#end_time`.** `getSelectedPlayer().endTime =
  endDate + 'T' + document.getElementById("start_time").value + "Z"` — applying/changing the
  Manual End Time field actually set the player's `endTime` using the *start* time's value,
  collapsing the playback range toward zero length. A straight copy-paste from the sibling
  `onchangestarttime()` that was never updated. This was the actual root cause of the reported
  playback failure.
- **`#audio_shift` had zero event listeners.** The input existed in `window.html` and
  `rtsp-over-websocket`'s element supports an `audioshift` setter for A/V sync, but nothing in
  `window.ts` ever read the field or assigned it — a UI control that looked functional but did
  nothing. Added `setaudioshift()` wired to the input's `change` event.
- **`set_use_universal_time()` chained through `.GMT` unnecessarily**:
  `getSelectedPlayer().GMT.coordinatedUniversalTime = ...`. `.GMT` returns a plain string (e.g.
  `"9"`), and assigning a property onto a string primitive throws in strict mode —
  `TypeError: Cannot create property 'coordinatedUniversalTime' on string '9'`.
  `coordinatedUniversalTime` was never nested under `.GMT` to begin with; it's `RTSPOverWebSocket`'s
  own independent setter. Fixed by dropping the `.GMT.` link entirely.

**Lesson**: `grep` for a handler's own name across the file after fixing one instance of a
copy-paste bug — `onchangestarttime`/`onchangeendtime` are exactly the kind of near-duplicate
pair where a fix to one raises the odds the sibling has the same mistake, and `#audio_shift`
being wired to nothing at all wouldn't have thrown or logged anything — it just silently never
worked, which is why it went unnoticed until someone asked "does the UI account for X" rather
than hitting a visible error.

## `SearchByUTCTime` capability and the capabilities-response object-vs-string trap

SUNAPI's Timeline Search only honors a `Z`-suffixed (UTC) date on devices whose
`/stw-cgi/attributes.cgi` capabilities response declares `SearchByUTCTime=true` (confirmed by
fetching the actual SUNAPI Application Programmer's Guide §8.6 — an internal-only host,
`http://55.101.56.209:8080/...`, reachable via plain `curl` but *not* through the WebFetch tool,
which force-upgrades `http://` to `https://` and that host doesn't speak TLS at all — worth
remembering if a future doc-lookup against an internal SUNAPI host gets a spurious
`WRONG_VERSION_NUMBER` from WebFetch: try `curl` directly before concluding the host is
unreachable). `window.ts` had a `#use_gmt` "Use timezone" checkbox that appends that `Z`
throughout every search/timeline call, with **no check at all** against this capability — see
`docs/architecture.md`'s "Playback controls" section for the fix
(`applySearchByUTCTimeCapability()`).

The more general finding underneath that fix, worth remembering on its own: **this codebase has
no XML capabilities parser** (a previous ~2500-line one was deliberately removed — see the
comment trail at `window.ts`'s `deviceInformation.attributes.IsAndroid` call site inside
`initPromise.then(attributes => ...)`), so `attributes` is a parsed object on JSON-firmware
devices but a raw XML *string* on others, and every existing `deviceInformation.attributes.X`
read (`MaxChannel`, `IsAndroid`) already silently degrades to `undefined` on the latter. Adding
`SearchByUTCTime` the same naive way would have had the identical silent-failure problem, so
`getCapabilityValue(attributes, name)` handles both shapes (direct property access on an object,
a targeted regex extraction on a string) instead — deliberately not a general parser, just enough
to read one named attribute out of either representation.

## Removing a button in favor of a segmented toggle: grep every reference to its old id first

Collapsing the standalone "Search 3 Month" button into the new 1 Day/3 Month segmented toggle
(see `docs/architecture.md`'s "Playback controls" section) removed `id="search_three_month_timeline"`
from `window.html`. Two `document.getElementById("search_three_month_timeline").disabled =
true/false` call sites elsewhere in `window.ts` (initial-state setup, and re-enabling once
`search_date()`'s calendar search confirms recorded data exists) were missed on the first pass —
same failure class as this file's `#broadcast`/`#usegmttime` entries: a property assignment on
`null` throws and aborts the *entire* enclosing function, in this case a
`document.querySelectorAll("rtsp-over-websocket").forEach(...)` setup callback, so the crash
surfaced as `Uncaught TypeError: Cannot set properties of null (setting 'disabled') ... at
NodeList.forEach` — several layers removed from the actual one-line cause. **Lesson, restated
because it keeps recurring in this file**: removing or renaming an `id` requires grepping *every*
`getElementById`/`querySelector` reference to it across the whole file before deleting the
element, not just the call sites you remember wiring up yourself in the same change.

## vis-timeline restyle: `groupTemplate()`'s `font-size: 3px` was a bug, not minimalism

While giving the Playback recording timeline (`vis.Timeline`, not `vis.Network` — see
`docs/architecture.md`'s pointer to `timeline.css`) a modern restyle, found that
`updateTimeline()`'s `groupTemplate()` set the group label and its "Hide" button to `font-size:
3px` via inline styles (`label.style.fontSize = "3px"`). Inline styles beat any external
stylesheet rule regardless of specificity, so no amount of CSS restyling could have fixed this —
it had to be removed at the source. There's no comment or test tying this to intentional
behavior (unlike some of this file's other "looks like a bug but isn't" entries), and 3px is
below any plausible legible size, so this reads as a genuine leftover mistake rather than a
preserved quirk. Replaced with CSS classes (`.timeline-group-label`/`.timeline-group-hide-btn` in
`timeline.css`) so the group label/button are both actually readable and themeable.

## Switch component: unifying 3 ad hoc toggle mechanisms into one, and why progressive enhancement was chosen

`window.html` had 5 switch-looking controls (dark mode, HTTP/HTTPS, Live/Playback, the Playback
1 Day/3 Month range, SUNAPI On/Off) built on 3 unrelated mechanisms that only happened to look
alike — a hand-rolled iOS-slider (`.theme-switch`), static `.segmented-toggle` radio/button
markup, and `segmentedToggle.ts`'s one checkbox-only helper. None of the three could express a
3+-option switch or a dot-instead-of-text option, and there was no single place to read the "how
does a switch work here" answer from. Replaced by `src/component/switch/`'s `mountSwitch()` — see
`docs/switch-component/` (MRD/PRD/SRS/DESIGN/TC) for the full spec.

Three implementation shapes were considered for the new component:

1. **A custom element** (`<ws-switch>`, `customElements.define`) — declarative, but would have
   meant rewriting every one of `window.ts`'s ~35 existing `.checked`/`:checked`/
   `classList.contains("active")` read/write sites across the 5 controls to go through a new
   element API instead, since a custom element normally owns and generates its own markup.
2. **A config-driven full-render function** (`renderSwitch(container, config): HTMLElement`) —
   same problem: generating fresh markup from a config object means the existing ids/names the
   ~35 call sites depend on would either need to be threaded through as more config, or the call
   sites would need to change to read the new function's return value instead.
3. **A progressive-enhancement function** (chosen) — mirrors what `segmentedToggle.ts` already did
   for its one case: `mountSwitch()` never generates a native `<input>`/`<button>`, only enhances
   whatever's already in the container (adding sibling labels/knob + CSS classes). Every original
   id/name/value attribute survives untouched, so all ~35 call sites needed **zero** changes.

The user explicitly asked for progressive enhancement over the other two, citing this exact
lowest-integration-risk reasoning, and asked for a **full migration** of all pre-existing switches
onto the new component rather than leaving them on the old mechanisms and only using
`mountSwitch()` for new call sites going forward — deliberately accepting the markup/CSS churn in
`window.html`/`window.css` in exchange for there being exactly one switch mechanism in this
codebase afterward, not four (three old + one new).

One non-obvious 5th control was found mid-migration: `#play_type_toggle` (Live/Playback) uses the
exact same `.segmented-toggle` CSS classes as HTTP/HTTPS but wasn't mentioned in the original ask
(which named 4 controls). Migrating it was necessary, not optional scope creep — removing the old
`.segmented-toggle*` CSS rules from `window.css` (superseded by `switch.css`) would have silently
unstyled it otherwise, since it depended on those same class names. **Lesson**: before deleting a
CSS class's rule block, grep the *whole* `window.html`/`window.ts` for every other element still
wearing that class, not just the elements the task description named — same "grep every reference
before deleting" lesson this file already records for element ids.

**Found in first real-world use (screenshot review), fixed same session**: the SUNAPI On/Off
switch was first mounted on `#sunapi_info` — the existing `.field` div that holds *both* the
`SUNAPI:` field-name `<label>` and the checkbox — instead of a dedicated wrapper around just the
checkbox. `mountSwitch()`'s `'segmented'` variant puts `border`/`border-radius: 999px`/`overflow:
hidden` on the whole container, so the field-name label ended up inside that rounded-pill border
too, rendering as two disjoint boxes instead of one clean pill (visibly different from HTTP/HTTPS
and Live/Playback, whose containers only ever held their own radios). Every other migrated control
already had a container scoped to just itself; SUNAPI didn't, and that mismatch wasn't visible from
reading the code — it only showed up once the page was actually rendered and screenshotted. Fixed
by adding `<div id="sunapi_toggle">` around just the checkbox, inside the existing `#sunapi_info`.
**Lesson**: `containerId` must be scoped to only the switch's own input(s), same requirement now
called out in `docs/switch-component/DESIGN.md` — and this class of CSS-scope bug is easy to miss
by reading markup/JS alone; a real render is what actually caught it here.

## Disclosure component: native `<details>`/`<summary>` chosen over a hand-rolled `aria-expanded` widget

Added `src/component/disclosure/` (`mountDisclosure()`) to make the Debug Information/Discovery/
RTSP log panels in `window.html` collapsible — see `docs/disclosure-component/` (MRD/PRD/SRS/
DESIGN/TC) for the full design.

**Built on native `<details>`/`<summary>`, not a custom `aria-expanded` button + CSS toggle.** The
browser already provides open/close, `Enter`/`Space` keyboard activation, and correct
expanded/collapsed semantics for free — reinventing that with a `<button aria-expanded>` + a
manually toggled content `<div>` would mean hand-writing all of it, purely to end up with the exact
same behavior the native element already has. This extension only targets evergreen Chrome/Edge
(`README.md`), so there's no compatibility reason not to rely on `<details>`. The only real problem
`mountDisclosure()` has to solve in JS is that `<summary>`'s native click-to-toggle activates on
*any* bubbling click, so an interactive control placed inside it (Debug Information's "Use"
checkbox / "Clear" button) would otherwise also collapse/expand the panel as a side effect of being
clicked — fixed with one `event.stopPropagation()` per named header control.

**Non-obvious part of that fix**: `#use_debug`'s checkbox is *nested inside* its own `<label
for="use_debug">`, not a sibling the label points at. Clicking the label's "Use" text fires a click
on the `<label>` element itself, which bubbles independently of the synthetic click the browser
separately dispatches on the checkbox — guarding only the checkbox's own click would still let the
label-text click through and toggle the panel. `guardHeaderControlClick()` walks up via
`closest('label')` and guards that ancestor instead when one exists, falling back to the control
itself otherwise (the case for `#clear_debug`, a plain unwrapped `<button>`).

**Two UX decisions confirmed with the user before building** (AskUserQuestion, matching the same
approach used for the switch component): all three panels **start collapsed** (they're diagnostic/
log output, not needed on every page load), and collapsed/expanded state is **not persisted**
across reloads — this codebase has no existing precedent for persisting this kind of UI-only
convenience state (contrast `#auto_discovery_toggle`, which persists to `chrome.storage.local`
because it's a functional setting, not a UI convenience), so not adding one here keeps the
component's behavior simple and matches the rest of the page.

Progressive enhancement, same convention as `src/component/switch/`: `mountDisclosure()` never
generates the `<details>`/`<summary>`/content markup, only sets initial `open` state and wires the
two optional header-control guards — `#debug`/`#result`/`#rtsp` and `#use_debug`/`#clear_debug`
kept their exact ids and only moved position in the DOM, so every pre-existing
`document.getElementById(...)` call site in `window.ts` needed zero changes.

## docs/ standardized: every `.md` file gets an MRD/PRD/SRS/DESIGN/TC directory + a metadata header

Two things changed across all of `docs/`, both user-requested:

1. **`docs/switch-component.md`/`docs/disclosure-component.md` (flat single files) were split into
   `docs/switch-component/`/`docs/disclosure-component/` directories**, each a full
   MRD/PRD/SRS/DESIGN/TC set — matching `docs/star-topology/`/`docs/native-https-proxy/`'s existing
   convention, which those two components hadn't followed originally (written before that
   convention's weight was fully appreciated for a component-sized doc, not just a full feature).
   Content mapped over near-1:1 (the original "Why this exists"/MRD-flavored material → MRD, the
   functional spec's interface → SRS, the enhancement-detection/migration-table/style material →
   DESIGN); the one genuinely new material was each set's `TC.md` — neither original flat doc had
   a test-case table, so both were written fresh, including an honest "not yet exercised by a live
   control" row for switch's 3+-option/dot-mode capabilities (implemented and validated, but no real
   `window.html` control uses them yet).
2. **Every `.md` under `docs/` (22 files) gained a standard metadata header**: `Title`/`Abstract`/
   `Status`/`Author`/`Milestone`/`Related docs` as a table right after the `# TYPE — Title` line,
   followed by a `## History` table. This was scoped as broadly as possible on purpose (confirmed
   via `AskUserQuestion` — the alternative was limiting it to just the two newly-split component
   sets) specifically because **none** of this repo's existing docs, including the already-mature
   `star-topology`/`native-https-proxy` sets, had ever carried this metadata; leaving them out would
   have made the two new sets inconsistent with the very convention they were just made to match.
   `History` rows for already-git-tracked files are real, pulled from `git log --follow --format='%as
   %s' -- <path>` (oldest first) rather than invented — e.g. `docs/architecture.md` got 4 content
   rows spanning 2026-08-12 through 2026-08-27 plus a final metadata-addition row, not just a single
   "1.0 initial" placeholder. `Milestone` reflects the git tag nearest the content's *most recent*
   real revision (not its origin) — `docs/architecture.md` is `Unreleased (post v1.0.2)` despite
   originating alongside the `v1.0.0` initial commit, because it kept being updated through
   2026-08-27, after the `v1.0.2` tag.

**Lesson, same class as this file's other "grep every reference before deleting" entries**: deleting
the two old flat `.md` files required finding and updating every cross-reference to them first —
`grep -rln "switch-component\.md\|disclosure-component\.md"` turned up 6 files
(`CLAUDE.md`/`README.md`/`MEMORY.md`/the skill file/`docs/architecture.md`/
`docs/control-panel-data-binding.md`) plus 4 source-code comments (`scripts/build.js`, both
`switch.ts`/`switch.css`, both `disclosure.ts`/`disclosure.css`, and one `window.ts` comment) — none
of which would have been obvious from just working inside the new `docs/switch-component/`/
`docs/disclosure-component/` directories. A stray, unrelated duplicate bullet was also found and
fixed in `README.md` while doing this pass — a leftover from an earlier session's transient
WSL/DrvFs write retry (see `CLAUDE.md`'s own note on that class of issue), not something this
change introduced.

## `src/shared-v2/`: a spec-driven, independent reimplementation of `window.html`/`window.ts`

A parallel front end at `src/shared-v2/`, built from scratch against a full SDD spec
(`docs/window-ui/` — MRD/PRD/SRS/DESIGN/TC), not copy-pasted from `src/shared/`. Builds to a side
artifact (`dist/shared-v2-preview/` via `npm run build:shared-v2`) — see `docs/window-ui/MRD.md`
for why the *source tree* is parallel, not an in-place rewrite. Its *build output*, however, is no
longer isolated from the real `dist/chrome-extension/`/`dist/nodejs/` outputs — see
["`npm run build:shared-v2` now overwrites the shipped `dist/` outputs" below](#npm-run-buildshared-v2-now-overwrites-the-shipped-dist-outputs)
for why and how that changed. Verified against the original for functional equivalence with a
Playwright suite (`tests/window-ui-equivalence/`, `npx playwright test`), backed by
`tools/mock-sunapi-server/` (canned SUNAPI HTTP responses, endpoint paths/params read directly out
of the vendored `@melchi45/rtsp-over-websocket` bundle, not guessed) and
`tools/equivalence-test-server/` (a generic static+WS server, reused for both pages, that replays
two fixed fixture devices over `/discover` instead of real UDP broadcast — WSL2 can't reach real
devices anyway, see this file's networking notes elsewhere).

**Real bugs found in the shipped original while building this**, confirmed live via Playwright, not
just read from source — each is deliberately *not* reproduced in `src/shared-v2/`, and the
equivalence test for it asserts the resulting asymmetry (old fails/crashes, new succeeds) rather
than cross-page equality:
- **NVR device type + "Use SUNAPI" always fails on the original.** `initSunapiManager()`'s
  `getDateInfo()` `.then()` branch (`window.ts` line ~2087) reads `element.device === 'nvr'`, where
  `element` is a stray reference to an outer-scope variable that's actually `undefined` at call
  time — not a stale-but-valid element as first assumed from reading the source. `element.device`
  throws a real `TypeError`, converted by the chain's own `.catch()` into an unconditional
  `use_sunapi_client_checkbox.checked = false`. Every NVR-type device fails to bootstrap SUNAPI, not
  just in some narrow edge case.
- **Playback `STOPPED` state can get buttons stuck.** `onstatechange()`'s `STOPPED` case calls
  `document.getElementById("timestamp_date").remove()`/`"timestamp_time"` unguarded — if a real
  stream never entered 'live' mode's `ontimestamp()` first (which is what lazily creates those two
  elements), this throws and aborts the rest of the `STOPPED` branch, potentially leaving
  Play/Stop/Pause/Resume disabled-state stuck. `src/shared-v2/videoControl.ts` uses `?.remove()`.

**One real spec gap found only by running the reimplementation, not by reading source carefully
enough**: an entire startup initialization block in the original (`window.ts` ~L380-414— today's-
date defaults for `#start_date`/`#end_date`/`#seeking_date`, initial `disabled`/`checked` state for
about a dozen controls across Audio/Video Control/Playback/Device) was missed by the first SRS pass
entirely, because it isn't attached to any one control's own event handler — it's the kind of thing
that's easy to skim past reading linearly but immediately visible as a wrong `#end_date` value once
two live pages are compared. Traced from one failing equivalence test (`TC-17`) back to the missing
block, not spotted proactively — the lesson being that "read the source" and "compare live
behavior" find genuinely different classes of gaps, and this SDD's Phase 4 iterate-to-green loop
exists specifically because of gaps like this one.

## `updateTimeline()`'s "hardcoded to today" bug that wasn't — a misdiagnosis, then a self-inflicted one

A user reported (against a **real device**, not the mock server) that Search Timeline returned
valid data but `vis.Timeline` showed nothing. Two separate investigations happened, in order:

1. **Reading `src/shared/window.ts`'s source** showed `updateTimeline()`'s `vis.Timeline` options
   hardcode `start`/`end` to *today's* calendar day and never adjust them afterward — a plausible-
   looking explanation ("real recordings from any other day render outside the visible window").
   A `visTimeline.fit(...)`/`setWindow(...)` call was added to `src/shared-v2/playback.ts` to "fix"
   this, and passed against `tools/mock-sunapi-server/`'s (then only 3-item) fixture.
2. **The user then reported real performance numbers from testing** with genuinely large data.
   Investigating that surfaced the *actual* bug: the real device's `getTimeline()` response is
   wrapped as `{TimeLineSearchResults: [...]}`, but `src/shared-v2/playback.ts` was passing the
   whole wrapper (not `.TimeLineSearchResults`) into `updateTimeline()`, which silently did nothing
   (`undefined.length`, swallowed by the outer `.catch()`). The mock server's fixture had the exact
   same unwrapped shape, so this was invisible to equivalence testing on either side. **Fixing this
   one line was the entire real fix.**
3. Scaling the mock fixture to ~150 items (matching the real report's volume) to verify the
   envelope fix then revealed that step 1's `fit()` "fix" was itself broken — it rendered **zero**
   `.vis-item` elements at that volume, versus the original's (correct, unmodified) full render.
   `vis.Timeline` (this vendored 4.20 build) already auto-fits its window to real item data the
   first time `setItems()` runs with actual items — the hardcoded `start`/`end` options only ever
   mattered before any items existed. The "bug" in step 1 never actually existed at runtime;
   `fit()`/`setWindow()` was removed entirely, and rendering matched the original exactly once both
   the real bug (2) was fixed and the fake one (1) was un-fixed.

**Lesson**: a plausible bug found by reading source alone, without a live side-by-side comparison
against real (or realistically-sized) data, produced a fix for a problem that didn't exist — and
that fix then became a second, real, more severe regression once real data volume exposed it. Both
`docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior" and `SRS.md`'s FR-7.6 carry this as
a retracted entry rather than silently deleting it, specifically so this reasoning trail (why it
looked right, and what live testing had to reveal to unwind it) isn't lost. See
`docs/window-ui/TC.md`'s TC-18 for the equivalence test at realistic volume that this whole thing
turned into.

## "vis.Timeline is slow" turned out to be redundant network round trips, not rendering

A follow-up to the entry above: after the envelope-unwrap fix, the user reported vis.Timeline
still *felt* slow against a real device (`requestAnimationFrame`/reflow console violations). Rather
than guessing again, this was profiled directly:

- **Chrome DevTools Protocol `Profiler` via Playwright** (`newCDPSession(page)` +
  `Profiler.start()`/`.stop()`, sampled during the actual `#search_timeline` click) showed ~95% idle
  time and under 50ms of real JS/layout work for a 150-item render — identical on both
  `src/shared/` and `src/shared-v2/`. vis.Timeline itself was never the bottleneck.
- **Counting actual HTTP requests** (`page.on('request', ...)` against
  `tools/mock-sunapi-server/`) during the same flow showed `initSunapiManager()`'s
  ~6-7-round-trip chain (attributes → videosource → videoprofilepolicy → videoprofile → timezone →
  dateinfo) firing **multiple times** for one user flow — the original has no guard against this at
  any of its ~12 call sites (every one only checks the target field/session state, never "is a
  chain already running"). Near-free on localhost/mock; each redundant chain is a real, compounding
  cost against actual camera network latency.
- One specific, very findable-only-live trigger: clicking `#use_sunapi_client_checkbox` right after
  typing credentials moves focus away from `#password`, and the **browser's own native
  blur-triggered `change` event** fires there even though nothing was edited — the original's
  unconditional re-init on that event turns it into a second full chain, effectively every time a
  user turns SUNAPI on right after typing a password.

Fixed with two narrow, independent guards in `src/shared-v2/` (a `sunapiInitInFlight` re-entrancy
flag in `state.ts`, and a same-value check in `session.ts`'s username/password handlers) — not a
rewrite of the many call sites' own pattern. See `docs/window-ui/DESIGN.md`'s "Deviations from
legacy behavior" (4th entry) and `docs/window-ui/TC.md`'s TC-27, which counts real network requests
rather than just checking DOM state, specifically because DOM-state-only equivalence checks had
already missed this class of problem entirely.

**Lesson**: when a performance complaint doesn't match where you'd instinctively look (here: "the
chart library must be slow"), profile before fixing — CPU sampling ruled out the suspected
component in one pass, and request-counting pointed straight at the real one. Both are cheap to set
up via Playwright + CDP and are worth reaching for before further source-reading guesses, especially
after the previous entry's lesson about what pure source-reading missed.

## Playback's Calendar search (`src/shared-v2/`-source-only) — why it's additive, not a replacement

Requested directly by the user: Playback + SUNAPI On gets a Calendar-driven search flow (pick a
day with recordings, rest fetches automatically) instead of the existing manual date-range flow
(`#playback_control`: type a date range, click Search Overlapped Id, click Search Timeline). Two
decisions worth recording, both confirmed via `AskUserQuestion` rather than assumed:

- **The old flow stays completely intact, reachable whenever SUNAPI is Off** (even in Playback
  mode) — this was explicitly *not* "the calendar replaces the old flow everywhere," because the
  calendar's own `calendarsearch`/`eventrules.cgi` calls need a live SUNAPI session to mean
  anything; without one there's nothing for it to show. `#playback_control` and the new
  `#playback_control_calendar` are separate markup with separate element ids on purpose (see
  `docs/window-ui/DESIGN.md`'s FR-7.8 section) — nothing about the old panel's ids or behavior
  changed to make room for this.
- **The Rule dropdown merges two different SUNAPI endpoints** (`getDynamicRulesOptions()` — what a
  channel *can* report — and `getDynamicRules()` — what's actually *configured*) because neither
  alone is enough: an unconfigured-but-supported event type is invisible from `getDynamicRules()`
  alone, and `getDynamicRulesOptions()` alone only has the less-friendly `Type_<Language>` label,
  not a configured rule's own `RuleName`/`EventName_<Language>`. The two sample JSON responses the
  user supplied don't even agree on which field holds the localized name
  (`Type_English` vs `EventName_Korean`) — the merge logic tries both, falling back to the raw
  `Type` value, rather than assuming one naming convention.

This whole feature has no `SunapiManager.ts` (`rtsp-over-websocket`) changes at all — every call it
needs (`getDeviceInfo`, `getDynamicRulesOptions`/`getDynamicRules`, `getCalendarSearch`,
`getOverlappedIdList`, `getTimeline`) already existed before this feature was scoped, confirmed by
reading `SunapiManager.ts` directly rather than assuming a new method would be needed.

**Real, only-found-by-running-the-suite conflict**: `tests/window-ui-equivalence/`'s pre-existing
FR-7.1-FR-7.7 tests (TC-15/16/18/27) had always turned SUNAPI on *before* exercising
`#playback_control`'s manual buttons — the natural order, and exactly the state this new feature
now shows the Calendar panel in *instead*. Four tests broke. The fix was on the test side (drive
`#search_overlapped_id`'s/`#hostname`'s own self-init guard instead of the checkbox, still
exercising the identical `initSunapiManager()` chain) rather than reconsidering FR-7.8's own
design — replacing the manual flow in that exact state is what was actually requested, so
`#playback_control` being genuinely unreachable there (not just hidden alongside a still-usable
alternate path) is correct, not a bug. Same lesson as this file's other "found live, not by
reading source" entries: a spec change's downstream effect on an *existing, passing* test suite is
easy to miss until the suite actually runs.

## `npm run build:shared-v2` now overwrites the shipped `dist/` outputs

`docs/window-ui/MRD.md`'s original "parallel, not in-place" call (`src/shared-v2/` builds to its
own `dist/shared-v2-preview/`, never touching the real `dist/chrome-extension/`/`dist/nodejs/`) was
explicitly reversed by the user, after the Calendar feature above landed and the equivalence suite
was green: `npm run build:shared-v2` (run after `npm run build`, or via `npm run start` which now
chains both) also overwrites `dist/chrome-extension/`'s and `dist/nodejs/examples/public/`'s
`window.html`/`window.js`/`scripts/socket.js` and adds `css/calendar.css` — see
`scripts/build.js`'s `buildSharedV2()`.

**Why**: the user wanted the real, actually-loaded Chrome extension (and the `npm run start`
example server) to show the new Calendar UI, not just a side preview at
`dist/shared-v2-preview/`/`http://localhost:8080/shared-v2/`. This request came at the end of an
escalating troubleshooting thread — the user kept building with `build:shared-v2` and checking
`npm run start`'s normal root URL, not realizing that command had always been a deliberately
separate, non-shipping artifact; repeating "they're separate build targets" several times across
that thread was the wrong response to keep giving once the actual ask became clear.

**What did *not* change**: `src/shared/` itself is untouched, and `src/shared-v2/` is still a
separate source tree/build target (not folded into plain `npm run build`) — only the *build
output's* relationship changed. The overwrite is conditional on `dist/chrome-extension/`/
`dist/nodejs/examples/public/` already existing, so `npm run build:shared-v2` run standalone (no
prior `npm run build`) still just produces `dist/shared-v2-preview/` alone.

**Known gap this creates, surfaced but not yet addressed**: `tests/window-ui-equivalence/` only
ever drove the nodejs/WebSocket runtime path (`IS_EXTENSION=false`); the extension-only
`IS_EXTENSION`-gated code paths in `src/shared-v2/` (native-host bypass checkbox, `chrome.*` APIs)
were implemented for spec completeness per `docs/window-ui/PRD.md`'s original Non-Goals but never
live-tested. Now that the overwrite makes those paths load-bearing in the real shipped extension,
that gap is a live risk, not just a documented non-goal — worth loading the extension unpacked and
manually exercising before relying on it in production.

## Playback Calendar's Rule dropdown: `getDynamicRules()`+channel filter, 1-based `Rule<N>`, not a `getDynamicRulesOptions()` merge

The Rule dropdown design in this file's "Playback's Calendar search" entry above (merge
`getDynamicRulesOptions()` + `getDynamicRules()` by distinct `EventSources[].Type`, e.g.
`"MotionDetection"`, use the raw `Type` as the value sent to `getTimeline()`) was never actually verified against a real device's
Timeline endpoint — only against the mock server, whose fixture never validated what `Type` values
the real endpoint accepts. The user reported directly, with the real request/response: a real
device's `recording.cgi?msubmenu=timeline` only accepts `Type=Rule<N>` — a rule identifier derived
from `eventrules.cgi?msubmenu=dynamicrules`'s `Rules` array, never an `EventSources[].Type` string.
`MotionDetection` etc. are never valid values there at all.

**The fix** (`src/shared-v2/modules/playbackCalendar.ts`): drop `getDynamicRulesOptions()` from
this flow entirely. `getDynamicRules(language)`'s own `Rules` array already has everything needed
per entry — `Rule` (→ dropdown value, prefixed `"Rule"`), `RuleName` (→ dropdown label, the
user-configured display name like `"움직임 감지 (CH1)"`), and `EventSources[].Channel` (→ filter: only
show rules whose `EventSources` include the currently-selected channel). This surfaced a second,
related gap: the Rule list is now inherently channel-scoped, but nothing previously refreshed it on
channel change — `device.ts`'s `changechannel()` now also calls
`refreshRuleSelectForChannelChange()` (no-op if the calendar panel isn't visible, to avoid a wasted
request in Live mode).

**A third, immediate follow-up correction**: the user reported, right after the above landed, that
the `Rule<N>` numbering the Timeline endpoint expects is **1-based**, one higher than
`getDynamicRules()`'s own 0-based `Rule` field — `Rule: 0` is `Type=Rule1`, not `Type=Rule0`. The
dropdown's value is `'Rule' + (entry.Rule + 1)`. Two off-by-similar-but-distinct real-device facts
surfaced back to back here (which endpoint/field to use at all, then its exact numbering base) —
neither guessable from the sample JSON alone, both only surfaced by the user actually running a
query against a real device.

**A fourth follow-up, also from the user**: `#event_rules_type` had no way to search *every* event
type at once — only one specific Rule at a time. `getTimeline()`'s own `type` parameter already
defaults to `"All"` when omitted (`SunapiManager.ts`'s `buildTimelineUri()`), so `"All"` (value
`"All"`) is now always the dropdown's first, default option, ahead of the channel-filtered Rule
entries — matching the exact query the user specified
(`recording.cgi?msubmenu=timeline&...&Type=All`).

**Lesson, consistent with this file's other "found only against a real device" entries**: the mock
server's fixture matched the *shape* of a real response (the user's own sample JSON) but nothing
validated the *query semantics* on the other end (what the Timeline endpoint's `Type` param
actually accepts, its numbering base, or that an "any type" option needed to exist at all) until a
real device was hit. A structurally-correct-looking design built from sample response JSON alone
can still encode a wrong assumption about how a *different* endpoint consumes that data — and can
miss adjacent requirements (like an explicit "search everything" option) that only become obvious
once someone is actually trying to use the feature.

## Intermittent real-device 401s (getCalendarSearch, then getTimeline): a shared-state race in the vendored `rtsp-over-websocket` library, not this app

The user reported, against a real device: `getCalendarSearch()` (Playback Calendar's month search,
SRS.md FR-7.8.4) came back `401 Unauthorized` while every other concurrent/nearby request succeeded —
and, when asked, confirmed it "doesn't always happen" (their own words: "항상 발생하는 것은 아닙니다").
That detail was the key clue: a deterministic bug would fail every time; an intermittent one meant a
timing-dependent race, not a wrong request.

**Root cause, found by reading `@melchi45/rtsp-over-websocket`'s `SunapiClient` source directly (not
guessed)**: `authCount`, meant to cap HTTP Digest retries *per logical request* (an unauthenticated
probe → `401` with a challenge → one retry with credentials, give up if that also fails), is actually
unscoped **instance** state on `SunapiClient`, shared across every call made through that client —
and there is no request queue/lock anywhere in `SunapiClient` or `SunapiManager` to prevent two calls
from being in flight at once. `playbackCalendar.ts`'s `initPlaybackCalendarPanel()` fires
`getDeviceInfo()` (via `fetchLanguageAndRules()`) and, essentially simultaneously — `mountCalendar()`
fires its first `onMonthChange` synchronously as part of mounting — `getCalendarSearch()` (via
`runMonthSearch()`). If this is the first time in a while either needs a *fresh* digest challenge
(no cached `authInfo` yet), both fire unauthenticated probes and both get `401` back; whichever is
processed first increments the shared counter and correctly retries with credentials, but whichever
is processed second sees the counter already at its cap and fails outright — its authenticated retry
is never sent. Which one loses is timing-dependent (an interleaving of two independent request
lifecycles), matching exactly "doesn't always happen."

**The fix, and why it's a call-site mitigation rather than a library fix**: `SunapiClient` is a real
bug — this exact race could in principle hit any two concurrent SUNAPI calls anywhere in this app,
not just this one call site — but it lives in `@melchi45/rtsp-over-websocket`, a separately
versioned, privately-published GitHub Packages dependency; fixing it there wouldn't take effect here
without a version bump and republish, out of scope for what was actually asked. Instead,
`playbackCalendar.ts` gained a `firstShowBarrier`: the very first `getCalendarSearch()` each time the
panel is (re-)shown now waits for `getDeviceInfo()`'s own request to settle before firing, guaranteeing
one request warms the shared digest-auth cache before its sibling fires. This only delays that one
first call — the calendar grid itself still renders synchronously. **Not reproducible in Playwright**:
`tools/mock-sunapi-server/` returns `200` directly, with no digest challenge/response modeled at all
(see `docs/window-ui/TC.md`'s "Not verifiable in this environment" list) — this fix is verified by
code review and against the real device only.

**A second occurrence, same root cause, that corrected the above's "safe once cached" assumption**:
the user then reported the identical symptom again, this time against `getTimeline()` specifically,
triggered by a day click — well after the panel's initial show, i.e. NOT the one cold-start window
`firstShowBarrier` guards. Two details the user gave along the way ruled out other explanations
before landing on the same root cause: pasting the exact failing URL directly into the browser's
address bar returned a normal `200` (rules out bad credentials, a malformed URL, or a camera-side
problem — the request is valid in isolation), and the browser itself had no errors (rules out a
CORS/mixed-content/certificate issue). Both point squarely back at *this app's own concurrent
request pattern*, not the request's content. `runOverlappedAndTimelineSearch()`
(`playbackCalendar.ts`, FR-7.8.5) fires `getOverlappedIdList()` and `getTimeline()` concurrently on
**every single day click**, not just once — so the original "once a challenge is cached, concurrent
calls are safe" belief above doesn't hold in practice; a fresh camera-side challenge/nonce
apparently isn't durable across arbitrary later requests the way that reasoning assumed (plausibly
nonce rotation or single-use enforcement server-side — not confirmed from source, since that logic
lives on the camera, not in the vendored library). **The fix**: sequence `getTimeline()` to fire only
after `getOverlappedIdList()`'s own request settles, on every call now, not just the first — the same
technique as `firstShowBarrier`, applied per-click instead of once-per-show. Side effect, not a
concern: `getTimeline()`'s `overlappedId` argument now reflects the just-fetched list from *this*
click rather than a stale value from a previous one.

**Standing takeaway**: this is a real bug in `@melchi45/rtsp-over-websocket`'s `SunapiClient` (see
that repo's own `MEMORY.md` — the shared, unscoped `authCount` retry counter), documented there as
not yet fixed. Any *other* place in this codebase that fires two-or-more independent SUNAPI calls
concurrently is a candidate for the same intermittent failure — FR-7.1/FR-7.3's own
`getOverlappedIdList()`/`getTimeline()` pattern in `playback.ts` fires them concurrently too and has
not been reported as failing, but that doesn't mean it's actually safe, only that it hasn't been hit
yet. If it comes up again, sequencing (as done twice here) is the known, tested mitigation; a real
fix requires a version bump + republish of the vendored library, which has been deferred twice now
in favor of the immediate, real-device-blocking fix.

**A third occurrence, predicted by the takeaway above, this time predating both of the fixes
already in place**: the user reported the identical symptom (real device, `attributes.cgi` AND
`system.cgi?msubmenu=deviceinfo` both `401`) one step earlier in the flow than either prior
instance — `initSunapiManager()`'s own `attributes.cgi` probe (`SunapiManager.init()`) racing
`fetchDeviceLanguage()`'s `getDeviceInfo()` (`system.cgi`). Root cause: SRS.md v2.16 moved
`fetchDeviceLanguage()` to fire "as soon as SUNAPI turns On" — `device.ts`'s
`on_change_use_sunapi_client()` calls `initSunapiManager()` then `fetchDeviceLanguage()`
back-to-back, synchronously — without accounting for `initSunapiManager()` itself needing a fresh
digest challenge for `attributes.cgi` at that exact moment (turning SUNAPI on is, by definition,
always a "cold" digest-cache moment for that device). Same fix pattern as before: `fetchDeviceLanguage()`
now fires from inside `initSunapiManager()`'s own `attributes.cgi` success handler (`device.ts`)
instead of from `on_change_use_sunapi_client()` directly, so it's sequenced *after* the request that
was already guaranteed to need a fresh challenge, rather than racing it. See docs/window-ui/DESIGN.md
v1.43/SRS.md v2.26. This confirms the takeaway's warning generalizes beyond the two call sites
already fixed — worth checking any future new SUNAPI call site fired at/near SUNAPI turning On,
not just ones added inside the Calendar panel.

## Playback Calendar's own grid was laid out horizontally — a stray `class="field"`, not a component bug

The user reported (with a screenshot): the month/weekday header and the day-number grid inside
`#playback_calendar` were rendering side-by-side in one row instead of stacked vertically. The
component itself (`src/component/calendar/calendar.ts`) was correct — its `render()` appends three
separate block-level children (`.calendar-header`, `.calendar-weekday-row`, `.calendar-grid`) that
should simply stack. The actual cause: `src/shared-v2/window.html`'s `<div class="field"
id="playback_calendar">` — `.field` (`window.css`) is `display: inline-flex; align-items: center`,
meant for label+input pairs elsewhere on the page, accidentally copy-pasted onto this container too.
That turned the calendar's three stacked sections into flex items laid out in a row, vertically
centered — which is also why the header/weekday content visually landed next to the *middle* row of
the day grid rather than above it (its small height, centered against the much taller multi-row
grid, put it near the grid's vertical midpoint). Fix: removed `class="field"` from that one div;
`calendar.css`'s own layout was never the problem, and no code in `calendar.ts` needed to change.

## `vis.Timeline` item positioning bug — real, reproducible, confirmed pre-existing, root cause not found

The user reported, against a real device, at ~150-item volume: every `.vis-item` in `#timeline`
renders (correct count, correct classes, correct text content) but every single one collapses to
the *exact same* pixel position — no `left`/`top` inline style is set on any of them at all (`vis`
positions items via `position: absolute` + inline styles; without one, all default to the same
spot). This was found while implementing the user's requested `updateTimeline()` redesign (merge
Normal/Event into one auto-stacked "All" group, dynamic per-Type coloring — see the FR-7.6 v1.14
entries in `docs/window-ui/SRS.md`/`DESIGN.md`), initially suspected as a regression from that
change.

**Confirmed NOT a regression from that redesign** — this was the single most important finding,
worth the effort spent reaching it: temporarily restoring the exact original, untouched two-group/
subgroup `updateTimeline()` code (matching what shipped before this session touched the function at
all) reproduces the identical failure, in the identical real-app context, at the identical volume.
Whatever this is, it predates today's work entirely and was never actually verified with real (or
even mock, ~150-item) data by a human looking at the rendered result — `tests/window-ui-equivalence/`'s
own TC-18/TC-32 only assert `.vis-item` *count*, never actual position, so this has been silently
passing undetected the whole time FR-7.6/FR-7.8 existed.

**What was individually ruled out** (each tested in isolation against the real running app, not
guessed): `stack: true` vs `false`; `groups` present vs. entirely removed; `subgroup` fields present
vs. absent; `maxHeight` from `60px` to `300px`; `#timeline`'s own `min-height` (`0` vs. an explicit
`60px` — the container itself measures a perfectly normal, non-zero width and height at construction
time regardless); the `new vis.DataSet(options)` vs. `new vis.DataSet()` constructor-argument quirk
(a previously-documented "confirmed harmless" pattern — still confirmed harmless, not the cause);
calling `.redraw()` after `.setItems()`; forcing a synchronous reflow (`void container.offsetHeight`)
before constructing the `Timeline`; `container.scrollIntoView()` immediately before construction, at
both `block: 'nearest'` and `block: 'center'` (confirmed via direct `getBoundingClientRect()`
logging that the container really is fully within the viewport when this is done — still broken);
item volume (reproduces identically with only 5 items, not just 150 — ruling out any
performance/virtualization-at-scale theory); calling `updateTimeline()` twice per action (confirmed,
via a call counter + stack trace log, that it's called exactly once); headless vs. headed
(`--headless=false`) Chromium; and `document.fonts.ready` timing (custom webfont not yet loaded at
measurement time). None of these changed the outcome.

**What was NOT successfully isolated**: a from-scratch minimal reproduction — same vendored
`vis.js`/`vis.css`, same exact 150-item data shape/timing, built through the exact same Vite/Rollup
IIFE bundling this app uses (ruling out an ESM/CJS-interop bundling explanation directly) — renders
every item correctly positioned and spread across the full width. Progressively adding back pieces
of the real app's actual ancestor chain around `#timeline` (`#container`/`#right_panel` with
`position: absolute; right/top/bottom; width: 70%`, nested `.panel-stack`/`.panel`/`.panel-body`
with `display: flex; flex-direction: column`) still rendered correctly in isolation — meaning
whatever the real trigger is, it depends on some aspect of the live page's actual state/DOM/CSS this
reproduction attempt didn't capture (a real device screenshot from earlier in this same session,
before this specific redesign, appeared to show a working, well-populated timeline — though that was
never confirmed against this exact ~150-item/1-day-search combination, so it isn't proof the bug is
new; it may simply never have been looked at closely enough before).

**Status: unresolved, reported to the user as such rather than silently shipped as fixed.** The
FR-7.6 v1.14 redesign (single auto-stacked group, dynamic coloring) is unaffected by this bug either
way and was kept — it's a real, independently-justified change the user asked for, not a workaround
for this issue. Whoever picks this back up next should start from "confirmed pre-existing,
reproducible at 5 items, not caused by groups/stack/height/scroll/volume/redraw/reflow/font-timing/
headless-mode, not reproducible in an isolated same-library same-bundling same-approximate-CSS test"
rather than re-deriving any of that.

## `updateTimeline()`'s v1.14 auto-stacked "All" group still wasn't enough — replaced with `stack: false` + per-Rule# rows

Immediately after the v1.14 redesign above shipped (single `"All"` group, `stack: true` for
automatic overlap-only sub-rows), the user reported the timeline was **still** too tall, and asked
for two more things: (1) `"All"` should show Normal + every Rule# together on one literal line, with
per-rule-type coloring, and (2) when the result set contains more than one distinct Rule#, each
Rule# should get its own additional row.

The root realization: `stack: true`'s "only stack where items overlap" was exactly the source of the
remaining height problem — a busy channel's Normal/Event segments overlap in time constantly, so
`"All"` kept growing new sub-rows anyway, just fewer than the old fixed 2-row layout. The fix was
`stack: false` (a single itemSet-wide `vis.Timeline` option, not per-group — confirmed by reading
`node_modules/vis/dist/vis.js`'s `Group`/`ItemSet` source: every `Group` shares its parent
`ItemSet`'s `options` object directly, so there is no way to stack one group and not another), which
forces every row to a literal single line regardless of overlap. Per-Rule# rows are then just
additional `vis.DataSet` groups (sorted by trailing rule number, e.g. `"Rule2"` before `"Rule10"`),
populated by adding each non-`"Normal"` event a **second time** with a different `id` (DataSet ids
must be unique) under `group: <its own Type>` — `"All"` and the Rule-specific row both hold their own
copy of the same event, which is why selecting/clicking either behaves identically (same
`start`/`end`/`className`, `select`'s handler already read `className` not `group`, so it didn't need
to change). `assignEventColorClass()` also moved from "whichever type is seen first this render gets
color 0" to parsing the trailing digits out of the type string (`"Rule3"` → palette index 2), so a
given Rule keeps the same color across separate searches instead of shifting with event order.
Finally, `maxHeight: '60px'` (right-sized for the old single-row assumption) became `height: 'auto'`
+ `maxHeight: '300px'`, so total height now tracks however many rows (`"All"` + N distinct Rules)
this particular render actually needs.

One test consequence worth flagging for whoever touches this next:
`tests/window-ui-equivalence/video-playback-audio.spec.ts`'s TC-18 used to assert the new page's
total `.vis-item` count equals the old page's exactly — that's no longer true by design, since
Rule#-typed items now render twice (once in `"All"`, once in their own row). The test was rewritten
to compare the old page's total against just the new page's `"All"`-row count (`.vis-foreground >
.vis-group` — one direct-child div per `vis.Timeline` group, `"All"` always first since it's added
first), asserting that's an exact match, and separately that the new page's grand total is strictly
higher. See `docs/window-ui/SRS.md` FR-7.6 v1.15, `DESIGN.md` v1.16, and `TC.md` v1.11.

## `vis.Timeline` replaced entirely by a new custom widget — the still-open positioning bug's fate

Right after the v1.15 change above shipped, the user attached a screenshot of a different
application's dark "ONVIF Timeline" view — a collapsible "ALL EVENTS" mini-overview row (a density
strip with a highlighted zoom-viewport range and a playhead), per-event-type named rows below it
with colored bars/duration labels, and explicit zoom controls — and asked for that visual style.
Offered a choice (`AskUserQuestion`) between reskinning `vis.Timeline`'s colors or a full custom
rebuild, the user chose the full rebuild, and separately chose to exclude the reference's per-event
thumbnail images (no data source for them — SUNAPI's `getTimeline()` returns no per-event image).

The reskin option wasn't just less-preferred, it was actually impossible to fully satisfy: grepping
the vendored `node_modules/vis/dist/vis.js` for `minimap`/`overview` returns zero matches — `vis.
Timeline` has no overview/minimap sub-widget at all, so the requested "ALL EVENTS" viewport-highlight
strip can't be reached by any amount of CSS restyling. This was the deciding factor recommended back
to the user before they chose.

Built a new component, `src/component/event-timeline/` (its own MRD/PRD/SRS/DESIGN/TC set,
`docs/event-timeline-component/`), hand-rolled vanilla DOM/TS matching `calendar`/`switch`/
`disclosure`'s no-charting-library convention. The core design insight: the overview row and the
detail rows are drawn on **two different scales sharing one zoom-window state** — the overview row
always scales to the *full data extent* (never zooms) and draws a highlight rectangle mapping the
current zoom window onto that same full-extent scale; every detail row scales to the *current zoom
window* instead. Dragging the overview's highlight rectangle (body = pan, edges = resize/zoom) is
therefore the same mechanism as the "ALL EVENTS" viewport display, not a second bolted-on scrollbar
widget. `updateTimeline()` in `playback.ts` still computes the exact same `"All"` + per-Rule#
`rows`/`items` shape the v1.15 change above established (`assignEventColorClass()`'s Rule#-keyed
coloring unchanged) — only the rendering layer changed, from a `vis.DataSet`/groups pair to this
component's own `rows: EventTimelineRow[]`/`items: EventTimelineItem[]` options.

One directly relevant consequence for the still-open item-positioning bug documented above (every
`.vis-item` collapsing to the same pixel position in this app's real `#right_panel` layout, root
cause never found): **it no longer applies to `src/shared-v2/`**, simply because `vis.Timeline` is
no longer used for this feature here at all — there's no `vis.Timeline` instance left in this code
path for that bug to trigger against. This is not a fix in any general sense: the bug's root cause
was never found, and `src/shared/`'s own untouched original still uses `vis.Timeline` for its
equivalent feature and remains fully exposed to it, unaffected by this change. Anyone revisiting
that bug later should look at `src/shared/window.ts`, not `src/shared-v2/`.

Since a second `mountEventTimeline()` call for the same container does NOT reuse a previous
instance (unlike `calendar`'s `WeakMap`-cached idempotency) — `playback.ts` rebuilds this widget's
entire `rows`/`items` from scratch on every search anyway, so caching would need its own `setData()`
API for no real benefit — `updateTimeline()` now explicitly calls the previous `state.eventTimeline`'s
`destroy()` before mounting a new one, replacing the old code's implicit "just overwrite the
variable, the DOM was already wiped by `innerHTML = ''`" pattern with an explicit teardown (also
disconnects the new component's own `ResizeObserver`, which `innerHTML = ''` alone would have
leaked). See `docs/window-ui/SRS.md` FR-7.6 v1.16, `DESIGN.md` v1.17, `TC.md` v1.12, and
`docs/event-timeline-component/` for the new component's full spec.

## Timeline items displayed raw `"Rule3"` instead of the configured `RuleName`, and matched the wrong channel's same-numbered rule

Reported directly by the user with a real device's `eventrules.cgi?msubmenu=dynamicrules` response:
Timeline results (`recording.cgi?msubmenu=timeline`) label events by `Type: "Rule<N>"` (1-based),
but the UI showed that raw string verbatim instead of the rule's own configured `RuleName` (e.g.
`"MD 1"`) — the `Rule<N>` → `RuleName` lookup already existed (`playbackCalendar.ts`'s
`populateRuleSelect()`, for the Rule dropdown, see the entry below this one for its 1-based-offset
history) but was never wired into `updateTimeline()`'s own item/row labels at all.

Fixed by caching the last `getDynamicRules()` response on `state.dynamicRuleEntries` (populated by
`refreshEventRules()`, the same fetch the dropdown already used) and adding `resolveEventLabel()` in
`playback.ts`, which converts a `"Rule<N>"` `Type` to `Rule: N-1`'s `RuleName`, falling back to the
raw string if nothing matches. `"Normal"` items are left untouched — they aren't rule-triggered data
and were already correctly special-cased elsewhere (`assignEventColorClass()`).

The first cut matched candidates purely by `Rule` number, and the user immediately followed up: since
`getDynamicRules()` returns every rule configured on the *whole device*, not scoped to one channel,
and `Rule` numbering isn't guaranteed unique across channels, matching on `Rule` alone risks
resolving to a *different channel's* same-numbered rule on a multi-channel NVR. The fix ties back to
something already established the hard way in the entry below this one: `recording.cgi`'s own
`ChannelIDList` query param and `eventrules.cgi`'s `EventSources[].Channel` field are the *same*
0-based numbering space (`Number(player.channel) - 1`) — so `resolveEventLabel()` now additionally
requires the candidate rule's `EventSources` to include a row whose `Channel` equals the currently
selected player's own 0-based channel, the exact same value already sent as this search's own
`ChannelIDList`. See `docs/window-ui/SRS.md` FR-7.6 v1.17/v1.19.

Separately, unrelated to the Rule-matching fix but landed alongside it (same user, same session):
timeline item selection previously nulled `endTime` and disabled `#end_date`/`#end_time` specifically
for `"Normal"`-classed items — an undocumented `src/shared/window.ts` quirk with no rationale found
anywhere in the original, reproduced in `src/shared-v2/` up through v1.17 purely for parity.
`recording.cgi` always returns a real `EndTime` for every result row regardless of `Type`, so nothing
about the data justified singling out Normal. Reported as unwanted; `onSelect` no longer branches on
`className === 'normal'` — every item now sets and enables both Start and End Time. `src/shared/`'s
own untouched original keeps the old behavior. See `docs/window-ui/DESIGN.md`'s "Deviations from
legacy behavior" (FR-7.6 v1.18 entry).

## `#timeline` outlived Playback mode: moving it to a sibling position (for FR-7.8's two-panel split) fixed one hiding case but broke another

`#timeline`'s `<div>` was deliberately moved out from inside `#playback_control` to a sibling of both
`#playback_control`/`#playback_control_calendar` when FR-7.8 (the Calendar search panel) was added —
otherwise a `display:none` ancestor would hide it whenever the *other* Playback panel was the one
showing, defeating the goal of both panels rendering into the same shared timeline. That fix was
correct as far as it went, but it was also the only place `#timeline` visibility was ever wired to
anything: `updatePlaybackSunapiUIVisibility()` only ever set `style.display` on the two panels
themselves, and once `#timeline` was no longer nested inside either one, nothing in the codebase set
its `display` back to `'none'` under any condition. The result: switching Play Type from Playback to
Live correctly hid the Manual Start/End Time fields (they live inside `#playback_control`) but left a
previous Playback search's rendered timeline sitting on screen indefinitely, since a plain
`style.display = 'block'` (set by `updateTimeline()`/`runOverlappedAndTimelineSearch()` whenever a
search returns results) never gets touched again by anything outside the search flow itself.

Reported directly by the user, who noticed the exact asymmetry ("Date picker hides, timeline
doesn't"). Fixed with one added branch in `updatePlaybackSunapiUIVisibility()` (`playbackCalendar.ts`),
gated specifically on `!isPlayback` (Live mode) rather than the pre-existing `showCalendar`/`else`
branches, so the original sibling-placement behavior — never hiding `#timeline` when only switching
*between* the two Playback sub-panels — stays exactly as before. The lesson for next time a shared
element moves out from under a hide/show ancestor for one reason: check whether anything else was
implicitly relying on that ancestor to hide it too, not just the one case that motivated the move. See
`docs/window-ui/SRS.md` FR-7.8 v1.20 / `DESIGN.md` v1.20.

## Calendar's highlighted-recorded-days data had no channel-change refresh, unlike the Rule dropdown right next to it

`getCalendarSearch(YYYY-MM, channel)` (FR-7.8.4) — the request behind the Calendar's highlighted
"this day has recordings" days — is channel-scoped the exact same way `getDynamicRules()`'s Rule
dropdown is (FR-7.8.2, see the entry above about that dropdown's 1-based `Rule<N>` offset). The Rule
dropdown already had a channel-change refresh, `refreshRuleSelectForChannelChange()`, called from
`device.ts`'s `changechannel()` — but nothing equivalent existed for the Calendar's own month search.
Switching `#channel` while the Playback (SUNAPI) Calendar panel was showing correctly re-fetched the
Rule list, but the Calendar kept showing whichever channel's recordings it had last fetched, until the
user happened to navigate to a different month (which re-fetches for the new month anyway, incidentally
also picking up the new channel).

Reported directly by the user, who also proactively stated the precondition mid-request: every one of
these Playback (SUNAPI) Calendar requests — Language, Rule dropdown, Calendar month search, day-click
Overlapped Id/Timeline — must only ever fire while Play Type is Playback. That's exactly what the
existing `panel.style.display !== 'none'` guard in `refreshRuleSelectForChannelChange()` already
enforces (`#playback_control_calendar` is only ever shown when Play Type is Playback *and* SUNAPI is
On — see FR-7.8's `updatePlaybackSunapiUIVisibility()`), so the new `refreshCalendarSearchForChannelChange()`
(`playbackCalendar.ts`) reuses that identical guard rather than inventing a separate Play-Type check,
and re-runs `runMonthSearch()` for whichever month/year the mounted `CalendarController` currently
reports. Wired into `device.ts`'s `changechannel()` right alongside the existing Rule-dropdown refresh.
See `docs/window-ui/SRS.md` FR-7.8.4 v1.21 / `DESIGN.md` v1.21.

## Channel change during Playback: the Calendar-data refresh above was only 1 of 5 things that needed to reset

Immediately after the fix above shipped, the user came back with the complete scenario they actually
needed: switching `#channel` while Play Type is Playback should (1) refresh the Calendar's
highlighted days for the new channel — the fix above — plus (2) hide `#timeline`, (3) reset
Overlapped Id and hide its UI, (4) reset Manual Start/Manual End Time and hide their UI, and (5) stop
the player, since it may still be playing/paused on the *previous* channel's recording.

The interesting design question was scoping: FR-7.1–FR-7.7's manual Playback flow has its own
Overlapped Id (`#overlapped_id_area`) and Start/End Time (`#start_date`/etc.) — should (2)-(5) reset
those too, or only this Calendar panel's equivalents? Resolved by checking which targets actually
have a show/hide mechanism to reset: `#timeline` and the player instance are genuinely **shared**
between both Playback UIs (one element, one player, regardless of which flow last drove them), so
(2) and (5) run whenever Play Type is Playback, unconditional on SUNAPI state. But the manual flow's
`#overlapped_id_area`/`#start_date`/`#end_date`/etc. are static, always-visible field-rows with
**no** show/hide toggle at all — they're core permanent controls, not a progressively-revealed
search result like this Calendar panel's own `#calendar_search_area` (hidden until FR-7.8.4's first
month search resolves). "Hiding" fields that were never hideable would be inventing new behavior
nobody asked for, so (3) and (4) apply only when this Calendar panel is actually visible (SUNAPI On).

Implementation replaced the previous entry's `refreshCalendarSearchForChannelChange()` with a
broader `resetPlaybackSearchStateForChannelChange()` (`playbackCalendar.ts`) doing all 5 steps, same
call site in `device.ts`'s `changechannel()`. One real wrinkle found while implementing it:
`runMonthSearch()` (FR-7.8.4) already always re-shows `#calendar_search_area` once its own fetch
resolves, by original design — completely reasonable for its two pre-existing callers (initial
mount, month navigation), but it would have silently undone this new function's own step-4 hide a
moment later, since re-fetching the month for the new channel is itself the tail end of this same
reset. Fixed by giving `runMonthSearch()` a `revealSearchArea` parameter (default `true`, so both
pre-existing callers are untouched) and passing `false` from this new function's own re-fetch call —
refreshing highlighted days for the new channel should never re-reveal controls that have nothing to
show yet, since no day has been clicked for that channel.

See `docs/window-ui/SRS.md` FR-7.8.6 v1.22 and `DESIGN.md`'s new flow diagram (v1.22) for the full
implementation.

## Moving Rule into `#calendar_search_area` surfaced a day-click-vs-hidden-container race the previous entry's reset introduced

Right after the 5-part channel-change reset above shipped, the user asked for a smaller, related fix:
`#event_rules_type` (the Rule dropdown) lived in its own field-row next to `#event_rules_language`,
both appearing the instant the Calendar panel opened. That's correct for Language (a device-wide
`attributes.cgi` setting), but Rule is actually a Timeline search *filter* — read at day-click time by
`runOverlappedAndTimelineSearch()` exactly like Overlapped Id and Manual Start/End Time. The user
wanted it to appear at the same moment as those fields (once the Calendar has loaded, not immediately
on panel open) and positioned visually right before Overlapped Id.

The fix was structural, not behavioral: move `#event_rules_type`'s markup into `#calendar_search_area`
(same id, same `getDynamicRules()` population, unaffected by DOM position), positioned first. Since
that container already had exactly the show/hide timing being asked for (hidden until FR-7.8.4's month
search resolves, hidden again by the previous entry's FR-7.8.6 channel-change reset), the move alone
satisfied both the timing and positioning requests with no new visibility logic needed.

But this exposed a genuine, previously-latent bug from the *previous* entry's own reset:
`#calendar_search_area` is deliberately left hidden after a channel change until the next month
navigation re-reveals it (so the reset doesn't immediately undo itself). A highlighted calendar day,
however, stays clickable the entire time, completely independent of that container's own visibility —
`onCalendarDayClick()` never checked it. Before this fix, clicking a day right after a channel change
(with no month navigation in between) would populate Rule/Overlapped Id/Manual Start-End Time into a
still-`display:none` container: the underlying state (player.overlappedId, the search results) would
all be correct, but the user would see nothing, since the whole thing was invisible. This was a real,
if narrow, timing window created by the previous entry's own fix, not a pre-existing issue — it only
became reachable once `#calendar_search_area` could be left hidden across a day click at all (before
that entry, the container was shown once early and never hidden again for the rest of the session).

Fixed with one line: `onCalendarDayClick()` now unconditionally re-shows `#calendar_search_area` as
its very first step, before touching any of the fields inside it. Cheap and idempotent when the
container was already visible (the common case — a month navigation almost always precedes a day
click), and correct in the one case it wasn't. See `docs/window-ui/SRS.md` FR-7.8.2/FR-7.8.5 v1.23 and
`DESIGN.md`'s corresponding note.

## Rule dropdown had no `change` listener at all -- changing it silently did nothing until the next day click

Immediately after the Rule-move entry above, the user pointed out the actual functional gap it made
visible: `#event_rules_type`'s value was only ever read inside `runOverlappedAndTimelineSearch()`, at
day-click time. Changing the dropdown afterward — say, narrowing an already-searched day down to one
specific Rule — had zero effect; the `#timeline` results already on screen (from whatever `Type` was
selected at the last click) just sat there stale until the user clicked a day again. Reported directly
by the user with the real `recording.cgi?msubmenu=timeline...&Type=All` request, pointing out `Type`
should reflect the Rule dropdown's current selection.

Fixed by splitting `runOverlappedAndTimelineSearch()` into three pieces: `buildCalendarSearchTimeRange()`
(the existing `#calendar_start_date`/time + GMT-conversion logic, now shared, returning `null` when no
day has been clicked yet so callers can silently no-op), `runCalendarTimelineSearch()` (just the
`getTimeline()` call + `updateTimeline()` redraw, using whatever Overlapped Id/date range/Rule are
currently set), and `runOverlappedAndTimelineSearch()` itself (day click) now just calls
`getOverlappedIdList()` first — same digest-auth-race sequencing as before, see the `runMonthSearch()`/
`getOverlappedIdList` entries above — then delegates to `runCalendarTimelineSearch()` as its tail step.
`#event_rules_type` gained a `change` listener calling `runCalendarTimelineSearch()` directly.

One deliberate scope decision: a Rule change does **not** re-fetch Overlapped Id. Overlapped Id
identifies which overlapping recording session to search within, entirely independent of the
Timeline's own `Type` filter — re-fetching it on every Rule change would just be a wasted, redundant
request for data that hasn't changed. See `docs/window-ui/SRS.md`/`DESIGN.md` FR-7.8.2 v1.24.

## A real device's Timeline response mixed in a different channel's Rule events -- `resolveEventLabel()`'s channel check wasn't enough on its own

Reported directly by the user with a screenshot of the live app: with Channel 1 selected/queried
(`ChannelIDList=0`), the rendered `#timeline` showed `Rule5`/`Rule6`/`Rule8`/`Rule9` rows alongside
CH1's own `MD 1 (CH1)`/`MD 2 (CH1)` rows — but those four Rules are configured on Channel 2, per
`eventrules.cgi`'s own `EventSources[].Channel`. The v1.19 fix a few entries above (channel-matching
in `resolveEventLabel()`) only affects the *label* shown for a Rule# row/item — it doesn't stop the
row/item from being built in the first place. Since `resolveEventLabel()` falls back to the raw
`Type` string when no channel-matching rule is found, a cross-channel Rule event still rendered, just
unresolved (`"Rule5"` instead of a real name) — exactly what the screenshot showed.

The real question this raised: is a channel's Timeline response from the device itself supposed to
be scoped by `ChannelIDList`, with these appearing due to a device-side quirk, or is this expected and
purely a client-side filtering gap? Either way, the client has no way to *request* a narrower
response than the device already returned, so the fix has to be client-side regardless: added
`eventAppliesToChannel()` (`playback.ts`), using the exact same `state.dynamicRuleEntries` cache/
0-based-offset lookup as `resolveEventLabel()`, and filtering `results[0].Results` down to
`channelResults` at the very top of `updateTimeline()`, before either the row-building or
item-building loop ever sees the array. Two deliberate "don't filter" cases, both erring toward
showing rather than hiding when uncertain: `"Normal"` (never rule-triggered, always belongs to
whichever channel was actually queried) and a `Rule<N>` with **no** entry in `state.dynamicRuleEntries`
at all — as opposed to an entry that exists but for a different channel. The former is a genuine
"can't tell" case (rules not cached yet, e.g., calendar panel not yet opened this session); filtering
it would only ever hide data incorrectly, never correctly, since there's nothing to compare against.
See `docs/window-ui/SRS.md` FR-7.6 v1.25.

## v2.0 Playback search redesign: "move Manual Start/End Time into the widget" turned into retiring FR-7.1-7.3's entire manual search UI

The user's original 5-item request (screenshot of the live Calendar panel) looked scoped to the
Event Timeline widget alone: fix cross-channel leakage (the entry above), make its 1H/6H/1D/1W/1M/1Y
buttons trigger a real re-fetch, and move "Manual Start Time"/"Manual End Time" into the widget as
"Selected Time." Reading the existing code suggested `#start_date`/`#end_date` (FR-7.1's manual
flow) served two roles at once — typed search-range input for `search_overlapped_id()`/
`search_date()`/etc., *and* the display overwritten by a timeline item click — so a clarifying
question was asked about how to handle the search-input role if the fields moved.

The user's answer reframed the whole feature: *"start_time isn't a search feature ... search should
default to 1 day, using the timeline's own preset buttons."* This wasn't just answering the question
asked — it asserted the *target* design directly, which turned out to mean `#start_date`/`#end_date`
were never meant to be a search-range input at all in the intended design, only ever the click-to-
play display (their apparent dual-role in the *existing* code was incidental, not something to
preserve). Tracing every call site confirmed the real scope: `search_overlapped_id()`/
`search_date()`/`search_oneday_timeline()`/`search_three_month_timeline()`/
`search_timeline_by_range()`/`runTimelineSearch()`/`onchangestarttime()`/`onchangeendtime()`/
`onchangesupportendtime()` — essentially all of FR-7.1-7.4 — had no reason to keep existing once
`#start_date`/`#end_date` were retired, since that was their *only* remaining role after the display
role moved to the widget.

Given the size of what this implied (retiring ~9 functions and ~10 markup elements, unifying two
previously-separate Playback UIs onto one search mechanism, and — discovered only by grepping test
files — rewriting roughly 40 Playwright assertions across `video-playback-audio.spec.ts` (29 refs),
`event-timeline.spec.ts` (its `openNewPageWithTimeline()` helper and TC-3/TC-9), and
`playback-calendar.spec.ts` (TC-28/31/32/34/36)), this went through `EnterPlanMode` before any code
changed — the plan called out the scope explicitly rather than silently expanding a "move a UI
element" request into a UI-removal one. Two more targeted questions during planning (the preset
buttons' anchor point — "now," confirmed by the user — and whether to preserve open-ended/no-End-
Time playback — yes, confirmed) filled in the remaining design gaps before implementation started.

**What landed**: both Playback UIs (manual FR-7.1, Calendar FR-7.8) now source their search range
from one mechanism — a default "1 day ending now" search auto-fires the moment either panel becomes
visible (`playback.ts`'s `updateManualPlaybackPanelVisibility()`, mirroring
`playbackCalendar.ts`'s existing `panelInitialized` pattern), and the Event Timeline's own preset
buttons re-fire that same search for `[now-preset, now]` on click via a new `onRangePresetSelect`
callback (`docs/event-timeline-component/SRS.md` FR-5 v2.0) — the component still makes no network
calls itself (NFR-1 intact), it only hands the caller `Date` math. "Selected Time" (FR-13) is the
widget's own input pair, used by `onSelect` (item click) and a new `onSelectedTimeChange` (manual
edit) alike, string-based (`YYYY-MM-DD`/`HH:mm:ss`) to avoid a new timezone-conversion surface — the
widget never becomes SUNAPI/GMT-aware, `playback.ts` still owns all of that. A genuine latent bug
surfaced and got fixed as a side effect, not a separate task: the old `onSelect` handler always
wrote to `#start_date`/`#end_date` (the *manual* flow's ids) regardless of which Playback UI was
actually showing, so selecting an item while the Calendar panel was active silently updated hidden,
wrong fields the entire time this feature existed. One canonical Selected Time, owned by the widget
both flows share, makes that class of bug structurally impossible now.

Since the widget is destroyed and rebuilt on every search (`docs/event-timeline-component/`'s own
"not idempotent by design," unchanged), Selected Time would otherwise reset to "now, no end" on
every single refresh (a Rule change, a preset click, ...) — `playback.ts`'s `lastSelectedTime`
persists the last real selection and re-applies it via `setSelectedTime()` right after each remount,
the same general pattern already used for the SUNAPI/GMT-agnostic split elsewhere in this codebase.

See `docs/window-ui/SRS.md`/`DESIGN.md` v2.0, `docs/event-timeline-component/SRS.md`/`PRD.md`/
`DESIGN.md`/`TC.md` v2.0, and the plan file this session used
(`functional-seeking-milner.md`) for the full implementation.

## v2.0's auto-fired search surfaced two real bugs that a user-triggered button had always masked

Turning FR-7.1's manual search from "a button the user clicks" into "a search that fires
automatically the instant Playback mode is entered" (the v2.0 redesign above) exposed two real,
pre-existing assumptions in `search_overlapped_id()`'s own logic that a human clicking a button had
always incidentally satisfied, but an unconditional auto-fire does not:

1. **`state.deviceInformation.attributes.MaxChannel` threw when read before it existed.**
   `state.deviceInformation.attributes` is only populated deep inside `initSunapiManager()`'s own
   ~6-7-request async chain (`device.ts`) — that function is fire-and-forget (`void`, no Promise),
   so `runManualTimelineSearch()`'s very next line, checking `Number(state.deviceInformation
   .attributes.MaxChannel) === 1` to decide whether to omit the `channel` argument for single-
   channel cameras, read `undefined.MaxChannel` and threw on this function's *first-ever* call each
   session. The original `search_overlapped_id()` has the exact same code, but a human only ever
   clicked it well after SUNAPI had already finished initializing via the checkbox flow, so the race
   was never actually reachable in practice. Caught by the (pre-existing) try/catch, so the visible
   symptom wasn't a crash — the search silently never ran, and `#timeline` never populated. Fixed
   with optional chaining (`state.deviceInformation.attributes?.MaxChannel`), falling through to the
   `else` branch (explicit `channel` argument) when not yet loaded — the same behavior every
   multi-channel device already takes.
2. **Auto-firing before any device is even selected surfaced real connection-error popups.**
   Switching Play Type to Playback is a perfectly normal thing to do *before* picking a device row
   (e.g., exploring the radio buttons first) — `state.getSelectedPlayer()` still returns a real,
   non-null player element in that state, just with an empty `hostname`. Auto-firing
   `initSunapiManager()`/`getOverlappedIdList()` against that blank device surfaced real
   `SunapiError`/`RTSPOverWebSocketBaseError`/connection-failure `popup()` calls from deep inside
   `initSunapiManager()`'s own chain, for a state that was never actually an error — found live via
   Playwright (`#myModal` intercepting a later, unrelated click). A user-triggered button never hit
   this either, for the same reason as bug 1: nobody clicks "Search Overlapped Id" before selecting
   a device. Fixed with a guard in `updateManualPlaybackPanelVisibility()`:
   `player !== null && player.hostname` before firing. Known remaining gap, not chased further
   (no test needs it, and every realistic flow selects a device before touching Play Type): if the
   user picks Playback *before* a device, the guard correctly skips the auto-search, but nothing
   currently re-triggers it once a device is picked afterward — a manual mode switch (Live, then
   back to Playback) would still self-heal, since `manualPanelInitialized` only flips `true` on the
   guard's success branch.

The general lesson: converting a user-gated action into an automatic one doesn't just change *when*
it runs, it removes every implicit precondition a human satisfied by the sheer act of choosing to
click it — both of these were "obviously fine" as written for a decade of manual clicks and only
became reachable the moment the click was removed.

## Draggable current-time marker (FR-14): a design error, corrected before it shipped

`src/shared/window.ts` shows `#seeking_date`/`#seeking_time` (Playback's current-position readout)
in the Video Control panel, driven by `ontimestamp()`'s `'playback'` case. The user asked for two
things on top of that: (1) show that same position as a moving line inside `#timeline`, and (2)
dragging that line should seek `rtsp-over-websocket`, updating `seeking_date`/`seeking_time` as it
does. Implemented first, incorrectly, as: move the `#seeking_date`/`#seeking_time` *display itself*
into the Event Timeline widget (a new "Current Time" readout inside `event-timeline.ts`), reasoning
by analogy from the FR-13 Selected Time consolidation earlier that same session (which *was*
explicitly requested — collapsing several scattered fields into one widget-owned control). That
analogy did not hold here and the user rejected it sharply: "누구 맘대로 Current time 을 timeline
에 넣으라고 했어... 내 의도를 모르면 물어봐라" (nobody told you to put Current Time in the
timeline — if you don't understand my intent, ask). The actual request was narrower: leave
`#seeking_date`/`#seeking_time` exactly where they already are; the timeline only gains a
non-duplicating visual marker plus drag-to-seek behavior on it.

Corrected design (see `docs/event-timeline-component/SRS.md` FR-14, v2.1): `setCustomTime()` now
also accepts `null` to hide the marker; `playback.ts`'s `ontimestamp()` only updates it while
`readyState === PLAYING`; `videoControl.ts`'s `onstatechange()` explicitly clears it
(`setCustomTime(null)`) on `STOPPED`/`PAUSED`, since `ontimestamp()` simply stops firing once
playback isn't `PLAYING` and nothing else would ever clear a stale line otherwise. Dragging the
marker (`onCustomTimeSeek`, fires once on pointer release, matching an earlier
"drag continuously vs. once on release" clarification from the same user) writes straight into the
existing `#seeking_date`/`#seeking_time` inputs and calls `player.seekingTime`, mirroring the
existing `onDoubleClick` handler's GMT-aware branching and `readyState === PLAYING` guard rather
than inventing a new seek pathway.

The general lesson, stated directly by the user: a consolidation pattern validated for one field
(Selected Time) does not automatically license applying the same move to a different field (Current
Time) just because they look structurally similar (both are "a time associated with the timeline").
When a UI-placement decision isn't explicitly covered by what was asked, ask before moving something
out of where it already lives — don't extend an approved pattern by analogy.

## FR-14 follow-up: two more real bugs found testing the corrected design, one pre-existing and unrelated

Testing the corrected FR-14 marker (above) surfaced two more real bugs, reported directly by the
user, neither of which was actually caused by FR-14 itself:

1. **`#seeking_date`/`#seeking_time` (and Forward/Backward/Speed/BestshotFilter) were invisible
   whenever the Calendar/SUNAPI flow was active** — pre-existing since FR-7.8, just never reported
   until someone went looking for Seeking Date/Time specifically. `updatePlaybackSunapiUIVisibility()`
   hides all of `#playback_control` (`display:none`) whenever `showCalendar` is true, but that
   container held more than manual-flow *search* UI — the "Control:" field-row (Forward/Backward/
   Speed/ISO checkbox/Seeking Date/Seeking Time) and BestshotFilter are video-playback controls with
   no relationship to which search flow found the recording. Fixed by extracting them into a new
   sibling, `#playback_video_controls`, gated on `isPlayback` alone — the same "shared, gated only on
   Playback mode itself" pattern `#timeline` already used (see FR-7.8's own DESIGN.md note), just not
   yet applied to this block when the Calendar split was first built.
2. **The marker didn't visually cover the "ALL EVENTS" overview row** — a real layout bug in the
   FR-14 work itself, not a regression: `renderCustomTime()` appended the marker into `.event-timeline-rows`
   (the detail-rows container), which is a *sibling* of the overview row's own element, not an
   ancestor of it — so `top:0;bottom:0` only ever spanned the detail rows, even though visually
   abutting the overview row above made it look like one continuous line. Fixed with a new
   `.event-timeline-rows-wrapper` containing both the overview row and `.event-timeline-rows`; the
   marker now positions/appends relative to that wrapper instead.

Neither bug was caught by Playwright (`event-timeline.spec.ts`'s TC-6/7/TC-8 failures at the time
were the unrelated pre-existing viewport/pointer-capture issues, not these) — both were found only
by the user manually exercising Playback against a real device. General note for this pattern
specifically: a `display:none` toggle on a *container* silently takes everything nested inside it
down with it, including elements that have nothing to do with why the container exists — worth
double-checking what's actually inside a panel before gating its visibility on a condition that only
applies to *part* of its contents.

## `#seeking_date`/`#seeking_time` retired: unified into the shared `#timestamp_date`/`#timestamp_time` readout

Legacy `window.ts` has two functionally-identical but separately-implemented read-only current-
position readouts in `ontimestamp()`: `'live'` mode lazily creates `#timestamp_date`/`#timestamp_time`
in `#live_control`; `'playback'` mode writes to a separate, always-present static `#seeking_date`/
`#seeking_time` pair instead. `src/shared-v2/` ported both mechanisms faithfully at first. The user
asked, across several messages, to fully unify these into one pair — `playback.ts` now has a single
`updateTimestampReadout(dateStr, timeStr)` helper (lazily creates `#timestamp_date`/`#timestamp_time`
in `#live_control` exactly like `'live'` mode always did) that both `ontimestamp()` cases call, and
the Event Timeline's `onCustomTimeSeek` (FR-14) drag-seek handler now writes into the same pair
instead of the retired `#seeking_date`/`#seeking_time`, which were removed from `window.html`/
`setupPlayback()` entirely (no longer referenced anywhere).

Two things worth remembering about how this was reached:
1. **The user's intent took several rounds to pin down exactly**, and I nearly misdiagnosed the
   underlying report as a *visibility* bug (the `#playback_video_controls` fix above, which was real
   and needed) when the user separately, explicitly wanted the two mechanisms *unified*, not just
   made visible. When a user says a field "disappeared" and a plausible visibility bug exists, that
   doesn't rule out the field also being the wrong mechanism entirely — confirm which one (or both)
   before considering it resolved. `AskUserQuestion` correctly disambiguated Live vs. Playback here,
   but the actual instruction ("route playback's readout through timestamp_date/timestamp_time") only
   arrived once the user pasted the exact legacy code block and named the target fields directly —
   worth reaching for that level of concreteness sooner when a Q&A round doesn't fully resolve intent.
2. **A "reverse playback" symptom was reported for the new drag-seek feature** ("이걸 움직여 재생하면
   역으로 재생됩니다") that I could not conclusively root-cause without real hardware (WSL2 can't
   reach real devices — see CLAUDE.md). The most plausible cause found via code review: `#speed`'s
   dropdown has negative options (`-0.25x`..`-256x`) for intentional reverse playback, and
   `changespeed()` sets `player.playSpeed` from it directly with no reset on seek — a stale negative
   selection from earlier testing would persist across an unrelated seek. Mitigated by having
   `onCustomTimeSeek` force `#speed`/`player.playSpeed` back to `'1'` on every drag-seek. This is a
   best-effort fix based on the most plausible mechanism identified, not a confirmed root cause —
   flagged as such rather than claimed fixed, since it couldn't be verified against real hardware.

## `npm run build:shared-v2` alone does NOT refresh `src/component/*` CSS in the shipped `dist/`

Edited `src/component/switch/switch.css` (a new disabled-radio style, FR-12) and ran only
`npm run build:shared-v2` to ship it — `dist/nodejs/examples/public/css/switch.css` stayed
byte-for-byte the OLD version despite the build reporting success, no error anywhere. Root cause:
`switch.css`/`disclosure.css` are copied into `dist/chrome-extension|nodejs`'s `css/` by
`scripts/build.js`'s function for the **original** `src/shared/` page (`npm run build`'s own asset
step) — they're genuinely shared components used by both pages (CLAUDE.md's switch-component note
doesn't say "-v2 only" for a reason), copied once from `src/component/` since that lives outside
`src/shared/`'s own `copyDir`. `buildSharedV2()`'s own dist-overwrite step (the thing that runs
`npm run build:shared-v2` on its own actually touches) only overwrites `window.html`/`window.js`/
`scripts/socket.js`/`css/calendar.css`/`css/event-timeline.css` per CLAUDE.md — it does **not**
re-copy `switch.css`/`disclosure.css`/`window.css`, since those are assumed already current from a
prior full `npm run build`. If that full build is stale (or was never run this session), editing a
`src/component/*` CSS file and only re-running `build:shared-v2` ships nothing — confirmed via a
direct `grep` on the dist output before vs. after adding a plain `npm run build` in between, which
fixed it. Takeaway: any edit to `src/component/switch|disclosure|calendar|event-timeline` CSS needs
a **plain `npm run build` first**, then `npm run build:shared-v2` on top, even though the CLAUDE.md
build docs only explicitly warn about this ordering for `window.html`/`window.js` — CSS shared this
way is silently subject to the exact same trap.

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

## `disabled` blocks user clicks, not a scripted `.checked` assignment — the HTTP/HTTPS lock's real bug

Locked `#http_type_toggle` to `document.location.protocol` outside the extension (previous entry-
adjacent session work) by setting `.checked` + `.disabled = true` once in `setupDevice()`. The user
reported the lock "seems reversed" — but on investigation the *initial* lock was correct; it just
silently broke the instant a discovered device was clicked. `discovery.ts`'s
`applyDiscoveredDeviceSelection()` (FR-2.5) re-syncs the radios to *that device's own* advertised
`http`/`https` (`row_data[5]`) on every selection, and `disabled` on a native `<input>` only prevents
*user* interaction (clicks) — it does nothing to stop a script from still assigning `.checked`
directly, which is exactly what that handler does. So selecting a device whose discovered protocol
happened to differ from the page's own scheme flipped the "locked" toggle right back, looking exactly
like a reversed/backwards lock even though the lock's own boolean logic was never wrong. Fixed by
guarding just those two lines with `if (IS_EXTENSION)` in `discovery.ts`.

Two lessons: (1) `element.disabled = true` is not a substitute for auditing every OTHER place that
writes to the same element's state — it only stops the one interaction path (direct user clicks) most
people think of first. (2) When a user says a fix "seems reversed," don't assume the comparison/
boolean logic itself is inverted — ask what sequence of actions they took; here the bug wasn't in the
lock's own condition at all, it was a second, unrelated code path re-asserting a different value
right after the correct one was already set.

**Follow-up**: the `discovery.ts` guard above turned out to only be the first of *two* places
re-asserting the radios, and fixing just it wasn't enough — the user retested with an exact repro
(`http://localhost:8080`, selecting a discovered `https://192.168.x.x/index.htm` camera on port 443)
and the toggle still flipped. The real, deeper trigger was one hop further down the event chain:
`applyDiscoveredDeviceSelection()` sets `player.port` to the device's own port; the player custom
element's own attribute setter for `"port"` dispatches a `'changeport'` event as a side effect
(unconditionally, regardless of extension/web — this comes from the vendored
`@melchi45/rtsp-over-websocket` library itself, not this app's code); `playerEvents.ts`'s
`onchangeport()` handles that by writing `player.https = (port === 443)`; setting `.https` on the
player triggers *its own* attribute setter, which dispatches `'changeprotocol'`; and
`onchangeprotocol()` (device.ts) is what actually flips the radios in response to *that*. None of this
touches `discovery.ts` at all — a fix scoped to that one file could never have caught it. Fixed by
also guarding `onchangeport()`'s `.https =` write (the real fix — this is what keeps the actual
outgoing connection scheme consistent with the lock, not just the radios' visible state) and, for
defense-in-depth, `onchangeprotocol()` itself.

Sharper version of the lesson above: when a value gets re-asserted through a chain of `.property =`
assignments that each trigger a custom element's own dispatch -> listener -> another `.property =`
assignment, "guard the place I see the wrong value appear" (`discovery.ts`, or later
`onchangeprotocol()`) finds the last stop in the chain, not necessarily the actual source. Tracing
which attribute setter in the *vendored library itself* fires which event was necessary here —
grepping the bundled `rtsp-over-websocket.esm.js` for `dispatch("changeport"`/`dispatch("changeprotocol"`
is what surfaced the `port === 443 -> .https` link, not anything visible from this app's own source
alone.

**Follow-up 2**: the user also asked for `#port` itself to get the same lock, explicitly distinguishing
intent from the extension case: in the extension, a selected device's own port stays the default
(unchanged); outside it, the port should default to `80`/`443` matching the locked scheme, not the
device's own advertised port. Extended `applyDiscoveredDeviceSelection()` (`discovery.ts`) with an
`IS_EXTENSION` ternary right where `row_data[3]` was previously used unconditionally.

## "Normal" gets its own Event Timeline detail row too — not a reversal of the earlier All-row merge

An earlier session merged what used to be separate Normal/Event rows into one combined `"All"` row
(see this file's much earlier `vis.Timeline` history), and Rule#-triggered events later each got an
*additional* dedicated detail row alongside `"All"` (v1.15) — but `"Normal"` was deliberately excluded
from that per-type row treatment (`ruleGroupIds` explicitly filtered `key !== 'normal'` in
`playback.ts`), so it only ever showed up merged into `"All"`, never as its own row. The user asked
for Normal to get the same per-type row every Rule# already has. This is additive, not a reversal of
the original All-row merge — `"All"` still exists and still shows everything combined; Normal just
also now gets a second copy of each of its own items in a dedicated `"Normal"` row, exactly the same
mechanism (`colorClass === 'normal' ? 'Normal' : Type` picks the second copy's `rowId`) already used
for Rule# groups, gated the same way (`hasNormal` mirrors "only add a row for a type that actually
occurs"). Worth remembering because the two changes look superficially contradictory read out of
context ("merge Normal into one row" vs. "give Normal its own row") — they're actually orthogonal:
the merge was about not having *separate Normal-only and Event-only* rows any more; the per-type rows
are a *supplement* to the merged "All" row, and Normal simply hadn't been given one yet.

## Empty preset results were silently discarded — `updateTimeline()`'s data extent was purely item-derived

Reported directly by the user, alongside two smaller Event Timeline asks (wheel-zoom on the overview
row's own track, which had none; and a devtools-only `__web-inspector-hide-shortcut__` class the user
saw in the Elements panel, which is a Chrome DevTools "H" hide-element artifact, not anything this
codebase ever adds — nothing to fix there). The substantial one: "1H should show the full hour even
with no data, same for 6H/1D/1W/1M/1Y." Two independent bugs compounded to defeat this:

1. `mountEventTimeline()`'s `dataStart`/`dataEnd` (the full extent used for the overview scale *and*
   the outer zoom-clamp bound) were always computed purely from `config.items`' own min/max — with
   zero items, or items narrower than the requested period, the displayed extent silently shrank to
   match, never the actual requested `[fromDate, toDate]`.
2. `updateTimeline()` (`playback.ts`) skipped mounting the widget *entirely* whenever
   `results[0].Results` came back empty — just a "Result is empty" popup and nothing else. A 1H
   preset with genuinely zero motion events in the last hour (an entirely normal outcome, not an
   error) hit this every time, so there was no widget at all to even apply a wider extent to.

Fixed both: `MountEventTimelineOptions` gained an optional `dataRange: {start, end}` that seeds the
extent instead of it being purely item-derived; `updateTimeline()` narrowed its "is this an error"
check to just the outer envelope (`results.length === 0`) and now always passes its own requested
range through as `dataRange` from both call sites (the manual flow's `fromDate`/`toDate`, the
Calendar flow's `strSearchStartTime`/`strSearchEndTime` parsed to `Date`s).

**Follow-up, found immediately by re-running the Playwright suite** (not by the user): the first cut
of the `dataRange` fix *unioned* it with the item extent, "defensively, in case an item ever falls
outside the requested range." This union broke TC-6/TC-7 (click an item) and TC-8 (click a Hide
button) hard — every item rendered but crammed into an unusably tiny, overlapping sliver, so real
mouse/Playwright clicks landed on the wrong item or nothing at all. Root cause:
`tools/mock-sunapi-server/`'s Timeline fixture is a **fixed historical date** (`2026-01-15`,
hardcoded), while the actual test run's "now" was 2026-09-01 — a real server would never return items
outside its query window, so unioning was supposed to be a no-op, but this mock always returns the
same static fixture regardless of the query's actual date range (already documented elsewhere in this
file). Unioning a "now"-anchored requested range with a fixture dated ~7.5 months earlier produced a
combined extent spanning that entire gap, compressing all 150 real items into a sliver at one edge.
Fixed two ways: (1) dropped the union entirely — `dataRange`, when provided, is now the extent,
unconditionally, matching how a real, well-behaved server actually works; (2) also fixed the mock
fixture itself (`buildMockTimelineResults()`) to anchor its ~150-item, ~10-11-hour cluster to
`Date.now() - 20h` (computed once at server startup) instead of the fixed calendar date, so it stays
within a realistic "last 24 hours" window for as long as the mock server process stays up. Confirmed
safe against `CALENDAR_SEARCH_RESULTS`'s own use of the old `MOCK_DATE`-keyed object first —
`parseRecordedDaysFromCalendarSearch()` (`playback.ts`) only ever reads the response's `Result`
bitmask values, never checks that the object's own date *key* matches the currently-displayed
calendar month, so changing the Timeline fixture's anchor doesn't affect that calendar test at all.
Also had to add a *third*, unrelated fix to keep the same test suite green: `applyDiscoveredDeviceSelection()`'s
new FR-4.10 port lock (see the entry above) forces `#port` to `80`/`443` outside the extension on
every device selection — which broke every test that selects the mock device (whose "camera" is
really just the mock server itself, reachable only on its own non-standard port) and then relies on
live SUNAPI communication afterward. Fixed by having the test's own helper explicitly refill `#port`
back to the mock server's real port right after selecting the row (mirroring how it already
re-fills `#username`/`#password`), rather than weakening the FR-4.10 lock itself for a test-only
convenience it was never meant to accommodate.

The general shape of the ORIGINAL bug is worth remembering: a "full extent" that's silently *derived*
from the data (rather than the *request* that produced the data) looks correct for every
well-populated test case and is wrong in exactly the case nobody tests by hand — a short,
genuinely-empty window. Deriving the extent from data was fine back when every search was guaranteed
non-trivial (the original 3-month/1-day manual ranges); it stopped being fine the moment 1-hour
presets made "legitimately zero events" a routine outcome rather than an edge case. Separately, the
union follow-up is its own lesson: a "defensive" fallback added for a case that "should never happen
against a real server" can still be the thing that breaks against a *test double* that doesn't behave
like a real server at all — worth checking what the test fixtures actually simulate before assuming
defensive code is free.

## `eventAppliesToChannel()`'s cross-channel filter could itself wrongly drop same-channel events

Reported directly by the user, comparing a real device's raw `recording.cgi?msubmenu=timeline`
response against the rendered `#timeline` — the response was dense/continuous, but the rendered
result had visible gaps. Traced to `playback.ts`'s `eventAppliesToChannel()` (added earlier, see the
"real device's Timeline response mixed in a different channel's Rule events" entry above): for a
`Rule<N>` type, it did `state.dynamicRuleEntries.find(candidate => candidate.Rule === ruleNumber - 1)`
— finds the *first* entry with that Rule number, then checks only *that one* entry's
`EventSources[].Channel`. `getDynamicRules()` can list the same numeric Rule configured separately per
channel (the earlier cross-channel-leak bug only makes sense if it does), so when a different
channel's same-numbered entry happened to sort first in the array, `.find()` landed on it instead of
the actually-queried channel's own entry — wrongly rejecting a legitimate same-channel event as
"belongs to a different channel." `resolveEventLabel()` right above it never had this bug: its own
`.find()` predicate already required Rule number **and** `EventSources[].Channel` together in one
compound condition. Fixed `eventAppliesToChannel()` to match: `.filter()` down to every entry sharing
the Rule number first, then check whether *any* of them include the queried channel, instead of
picking one entry via Rule number alone and trusting it. General lesson: two functions solving the
"same Rule number, ambiguous across channels" problem right next to each other, only one of which
actually disambiguates correctly, is exactly the kind of inconsistency that's invisible reading either
function in isolation — worth checking that near-duplicate lookup logic in the same file actually
agrees before trusting a "this one's already been fixed" comment to also cover its neighbor.

## Event Timeline's Normal row had a different height than every other row — a bare `.normal` CSS class collision, not a component bug

Reported directly by the user, alongside two related layout complaints (row-title labels not lining
up across rows, and the overview row's collapse button not actually collapsing it — see below and
`docs/event-timeline-component/SRS.md` v2.9 for all three). This one took a real browser + DOM
inspection to find, not just reading the component's own source (`event-timeline.ts`/`.css`
individually looked correct in isolation): `src/shared-v2/`'s `window.html` loads `css/table.css`
reused as-is from `src/shared/` (same shared-asset convention as `socket.ts`), and that file has its
own, unrelated `.normal { height: 40px; border: 1px solid red; }` rule — meant for something else
entirely in the discovery result table. `playback.ts`'s `assignEventColorClass()` returns the bare
string `'normal'` as the Normal row's `colorClass`, which event-timeline.ts then adds as a literal,
un-namespaced CSS class on that row's label (`event-timeline-row-label normal`) and its items
(`event-timeline-item normal`) — a plain, single-class selector match, so table.css's rule applied
right alongside event-timeline.css's own (more specific, two-class) `.event-timeline-row-label.normal
{ color: ... }`, inflating just that one row's header height (measured live: 50px vs. 36px for every
other detail row) and painting a red border nobody asked for. None of the *other* color classes
(`motiondetection`, `ai`, `unknown`, ...) happened to collide with anything else on the page, which is
exactly why this stayed invisible until "Normal" specifically was added as its own detail row.
Fixed by namespacing every one of `EVENT_COLOR_CLASSES`/`assignEventColorClass()`'s color-class
strings with an `evt-` prefix (`evt-normal`, `evt-motiondetection`, ...) — matching the
`--evt-<class>-border`/`-bg` custom-property naming already used for the same classes — and updating
`event-timeline.css`'s selectors and the equivalence-test suite's own `.normal`-keyed locators to
match. General lesson: a component's own CSS/TS can be internally 100% consistent and still break
from a class-name collision with a completely unrelated, page-wide stylesheet it happens to share —
worth namespacing dynamically-assigned class tokens defensively rather than assuming a short, generic
name like `normal`/`ai`/`unknown` is safe just because nothing *inside* the component itself uses it
for anything else.

**Follow-up, requested directly by the user right after the `evt-` fix landed**: `table.css`'s
`.normal` rule had its `height: 40px` line deleted outright (its `border` line is untouched — only
the height was ever implicated), rather than leaving it in place now-unreachable behind the rename.
Same change also standardized every row to a fixed `height: 20px` (`.event-timeline-row`/
`.event-timeline-row-track`/`.event-timeline-overview-track`, previously auto/30px/25px
respectively) — see `docs/event-timeline-component/SRS.md` v2.10.

**Follow-up, requested directly by the user right after the `evt-` fix landed**: `table.css`'s
`.normal` rule had its `height: 40px` line deleted outright (its `border` line is untouched — only
the height was ever implicated), rather than leaving it in place now-unreachable behind the rename.
Same change also standardized every row to a fixed `height: 20px` (`.event-timeline-row`/
`.event-timeline-row-track`/`.event-timeline-overview-track`, previously auto/30px/25px
respectively) — see `docs/event-timeline-component/SRS.md` v2.10.

## Event Timeline row titles didn't line up, and the overview row's collapse button didn't actually collapse it

Two more parts of the same user report as the `.normal` collision above. Both root causes were
visible only by inspecting real rendered geometry (`getBoundingClientRect()`), not by reading the
CSS/TS in isolation:

- **Row-title alignment**: only the overview ("ALL EVENTS") row's header has a leading collapse
  button (`▾`); every detail row's header goes straight from its left edge to the label. That extra
  button (plus its `gap`) pushes the overview row's own label ~20px further right than every detail
  row's label starts, so the label column doesn't line up as the eye scans down the row headers.
  Fixed by giving every detail row header an invisible, same-width spacer
  (`.event-timeline-collapse-btn-spacer`) in the same position the real button occupies on the
  overview row — not by removing the button or restructuring the layout.
- **Collapse button**: `.event-timeline-overview-collapsed .event-timeline-overview-items { display:
  none; }` only ever hid the item markers, leaving the track itself (and the draggable
  zoom-window highlight inside it) at its original full height — clicking `▾` visibly changed
  nothing about the row's own size, just emptied it out, which reads as broken rather than as
  "collapsed." This was in fact the *documented, deliberate* v2.3-era design (SRS.md FR-3: "the
  highlight rectangle itself stays visible either way, since it's the pan/zoom control, not just a
  display") — reversed here per the user's direct, current request: the selector now targets
  `.event-timeline-overview-track` (items, highlight, and edge-handles together), so collapsing
  genuinely folds the row down to just its header, at the cost of the highlight/pan-zoom control
  also being unavailable while collapsed. Worth remembering next time this area changes again: this
  is the second time this exact behavior has flipped (v2.3 deliberately chose "keep the highlight
  visible", v2.9 deliberately reversed it) — check history before assuming either direction is
  obviously correct.

## Overlapped Id moved into the Event Timeline widget — remounting on Rule change nearly clobbered a manual pick

Requested directly by the user: move Overlapped Id (previously two separate, near-identical
`<select>`s DOM-built by `playback.ts`'s manual flow into `#overlapped_id_area` and
`playbackCalendar.ts`'s Calendar flow into `#calendar_overlapped_id_area`) into the shared Event
Timeline widget's own toolbar, immediately left of the 1H/6H/1D/1W/1M/1Y preset buttons — the same
single-canonical-control move `docs/event-timeline-component/SRS.md` v2.0 already made for Selected
Time. See that doc's FR-15 (v2.11) and `docs/window-ui/SRS.md` v2.14/DESIGN.md v1.28.

The one real design trap: `event-timeline.ts`'s `mountEventTimeline()` is **not** idempotent (FR-12)
— every `updateTimeline()` call fully destroys and rebuilds the widget, Overlapped Id select
included. `playbackCalendar.ts`'s Rule dropdown (`#event_rules_type`'s `change` listener,
`runCalendarTimelineSearch()`) redraws `#timeline` on every Rule change but deliberately does **not**
re-fetch Overlapped Id (`getOverlappedIdList()` doesn't depend on `Type`) — so a naive port would
have silently reset a user's manually-picked Overlapped Id back to the list's own default every time
they changed the Rule filter, since the freshly-remounted select has no memory of what was selected
before the destroy. Fixed by having `runCalendarTimelineSearch()` compute the query's own
`overlappedId` from `state.eventTimeline?.getOverlappedId()` (the *live*, pre-remount selection)
whenever it's still a member of the cached `currentOverlappedIds` list (true for a same-day Rule
change), falling back to that list's own default only when it isn't (a genuinely fresh day/preset
fetch just replaced the list) — and threading that same resolved value back into `updateTimeline()`'s
new `selectedOverlappedId` parameter (`event-timeline.ts`'s `setOverlappedIds(ids, selectedId)`) so
the remounted select keeps showing it instead of silently snapping to the default. General lesson:
whenever a stateful control moves into this component, check every caller that redraws `#timeline`
*without* also re-fetching that control's own data — FR-12's full-remount-every-time design means
"the control's value" and "the data used for the just-completed query" can silently diverge unless
the caller deliberately threads the query's actual value back through the next mount.

## `src/shared-v2/` build shipped with no sourcemaps — same gap as `@melchi45/rtsp-over-websocket`

Reported need: debug `playerEvents.ts`'s `element.addEventListener('timestamp', ontimestamp)` →
`playback.ts`'s `ontimestamp()` (FR-7.7) in the actual browser console — after the TS→JS build,
DevTools could only step through the bundled/minified `window.js`, not the original
`src/shared-v2/modules/*.ts`.

Root cause, and fix, is the same shape as `@melchi45/rtsp-over-websocket`'s own version of this gap
(see that package's own `MEMORY.md` — worked on directly earlier in the same session, initially
*in that repo* on a misidentified `onTimestamp` in its `src/player/react/Player.tsx`, which is a
different, unrelated no-op listener; the real ask was always this repo's `src/shared-v2` one).
`src/shared-v2/vite.config.ts` never set `build.sourcemap`. Fixed by adding `sourcemap: true`
(unconditional — `npm run build:shared-v2` and the new `npm run build:shared-v2:dev` both emit
`window.js.map`), converting the config to `defineConfig(({ mode }) => ({...}))` so a new
`build:shared-v2:dev` script (`scripts/build.js`'s `buildSharedV2({ dev: true })`, wired to
`node scripts/build.js shared-v2:dev`) can pass `--mode development` through to `vite build` and
set `minify: mode !== 'development'` — mirroring `@melchi45/rtsp-over-websocket`'s own
`build:player`/`build:player:dev` split exactly. `buildSharedV2()` also now copies
`rtsp-over-websocket.esm.js`'s sibling `.map` (guarded with an existence check, since an
older-installed copy of that package may predate its own sourcemap support) alongside the existing
`rtsp-over-websocket.esm.js` copy into `external-lib/rtsp-over-websocket/` — the Worker-chunk
sourcemaps under its `assets/` subdirectory were already covered by the existing wholesale
`copyDir()` call.

**Caught only by actually running the build and checking for the file**: `sourcemap: true` alone
was not sufficient — `buildSharedV2()` copies specific named files out of `build/shared-v2/` into
`dist/shared-v2-preview/` (and, in the overwrite loop, on into the real `dist/chrome-extension/`/
`dist/nodejs/examples/public/`) rather than the whole directory, and the original file list
(`window.html`, `window.js`, `scripts/socket.js`, ...) predates sourcemaps existing at all, so
`window.js.map` was silently never copied anywhere — Vite wrote it into `build/shared-v2/` and it
just sat there, unreferenced, while every `dist/` output shipped a `//# sourceMappingURL=
window.js.map` comment in `window.js` pointing at a file that didn't exist alongside it (a 404 in
DevTools' Network tab, not a build error — easy to miss without actually opening DevTools against
a real build). Fixed by adding `window.js.map` to both the initial assembly copy list and the
real-`dist/`-overwrite loop.

New `.claude/skills/window-ui/SKILL.md` added alongside this, mirroring the existing
`shared-window` skill's structure but scoped to `src/shared-v2/`/`docs/window-ui/` — no such skill
existed before despite `src/shared-v2/` being an actively-developed, separately-specced tree;
`shared-window`'s own text already explicitly disclaims covering `src/shared-v2/` changes, so this
fills a real gap rather than duplicating it. `docs/window-ui/DESIGN.md`'s "Build wiring" section
updated to match (v1.31).

**Known loose end, not addressed here**: while investigating this, `package.json`'s
`@melchi45/rtsp-over-websocket` dependency was temporarily pointed at `file:../rtsp-over-websocket`
(a sibling checkout) to pick up that package's own sourcemap fix without waiting on a registry
publish, per the user's explicit "temporarily" request — then reverted back to the registry
`^1.1.7` spec in `package.json`, but *without* a following `npm install`, so `node_modules/
@melchi45/rtsp-over-websocket` is (as of this writing) still a symlink to the local checkout even
though `package.json`/`package-lock.json` no longer say so. Debugging into that package's own code
(vs. just this repo's `src/shared-v2/modules/*.ts`) currently still works only because of that
stale symlink — a plain `npm install` run from here on would silently replace it with whatever's
actually published to the registry (no sourcemaps, unless that package has since been published
with its own fix). Worth reconciling deliberately (either commit to `file:...` for local player-repo
development, or run `npm install` for real and accept losing local-checkout debugging) rather than
leaving it in this mismatched state.

## Event Timeline current-time marker drifting from the playback readout it should match

`playback.ts`'s `ontimestamp()` (FR-7.7) computes two things on every `'playback'`-mode `timestamp`
event: the `#timestamp_date`/`#timestamp_time` readout (via `updateTimestampReadout()`) and the
Event Timeline's current-time marker (`state.eventTimeline.setCustomTime()`, FR-14). These used to
be computed by two *separate* code paths from the same `timestamp.detail.local`/`.timestamp`
payload — the readout via a plain `new Date(...).toISOString()` split into date/time strings, the
marker via a parallel `moment`-based calculation that branched on `#use_gmt`/device type
(`timestamp.detail.timezone`-derived UTC offset for the GMT case, `.utc()` otherwise). Reported
directly by the user with a screenshot: the marker sat far to the right of the actual playback
position, while the readout right next to it in the Video Control panel correctly showed the real
time. The practical fix, and what the user asked for directly, was to stop computing the marker's
Date separately at all: `updateTimestampReadout()` now moves the marker itself, reconstructing the
same instant its own `dateStr`/`timeStr` already represent. A new `moveTimelineMarker` parameter
(default `true`) preserves the existing "only move while actually PLAYING, else clear" guard the
`'playback'` case needs (a late in-flight timestamp must not re-draw a stale marker right as
`onstatechange()` clears it on PAUSED/STOPPED, per FR-14's own comment) — the caller passes
`elementPlayer.readyState === PLAYING` through instead of branching on it separately after the call.

**First attempt at this reconstruction was itself wrong, caught live by the user asking a follow-up
question.** `dateStr`/`timeStr` are produced by splitting a `'Z'`-suffixed `toISOString()` string
(`timestamp.detail.local`/`.timestamp`, both always ISO+`'Z'` regardless of any GMT setting), so
reappending `'Z'` when reconstructing (`new Date(dateStr + 'T' + timeStr + 'Z')`) looked like the
obvious round-trip. But the Event Timeline's own *items* (`updateTimeline()`'s
`new Date(timeline_element.StartTime)`) parse SUNAPI's actual wire format — a bare, timezone-less
`"YYYY-MM-DD HH:mm:ss"` string, no `'Z'` at all — which JS parses as **local** time, not UTC (see
`tools/mock-sunapi-server/server.js`'s `formatLocalSunapiTime()` comment, itself written after an
earlier live bug where the mock fixture's own `StartTime`/`EndTime` got this backwards). Appending
`'Z'` to the marker's reconstruction interpreted it as UTC instead, silently shifting the marker's
epoch by this machine's own UTC offset relative to how the surrounding items are positioned — the
exact same class of error already fixed once for the fixture itself, just relocated to the marker
side of the same timeline. The user then explicitly directed that this decision be tied to
`#universaltime_checkbox` (`player.coordinatedUniversalTime`) instead of being unconditional either
way: checked means this device's own timestamps are being treated as true UTC (append `'Z'`),
unchecked means local-styled digits (no `'Z'`, matching `formatLocalSunapiTime()`'s own convention).
Note that this checkbox's only other effect anywhere in the codebase is unrelated — it gates the
vendored `@melchi45/rtsp-over-websocket` player's own outgoing NVR backup/rangeClock request
formatting (`buildTimelineUri()`-adjacent code), nothing about the `'timestamp'` event's own
`local`/`timestamp` fields or how SUNAPI's Timeline response is parsed — but the user's own domain
knowledge of the intended semantics ("Coordinate UTC Time") took precedence over that code-only
reading, and this is the second follow-up question in this same fix that corrected an assumption a
pure read of the existing code led to (see the `'Z'`-appending mistake above) — a sign this specific
area is easy to get subtly wrong from code alone and worth double-checking against the user's own
understanding of the device/checkbox semantics before changing again. `updateTimestampReadout()`
also now `console.log`s the resolved marker Date on every move (prefixed `[FR-14]`), per the user's
own request, so the actual value can be checked live in the browser console against
`#universaltime_checkbox`'s state. **Removed later the same day**, once that log had done its job
diagnosing the camera seek bug below (it fires on every timestamp update — many times a second
during playback — and was pure noise once the real fix landed) — see the next entry and
`docs/window-ui/SRS.md` FR-7.7 v2.20.

## Camera playback seek silently landed on the wrong position — `useIsoTimeFormat` was never set

Reported directly by the user: dragging the Event Timeline's current-time marker (FR-14) to a new
position always resulted in playback landing on the same wrong spot, regardless of where the marker
was dropped — confirmed with two separate drags to two different targets (`16:06:22`, then
`16:37:27`), both reporting back the exact same actual playback position (`15:43:19.434`).

Root cause lives in the sibling `@melchi45/rtsp-over-websocket` package (a local `file:` dependency
here, `/mnt/e/workspace/rtsp-over-websocket`), not this repo's own code:
`RTSPOverWebSocket.ts`'s `seeking()` only updates the actual outgoing `rangeClock` for camera
devices when `player.useIsoTimeFormat` is truthy —

```ts
if (this._deviceType === 'camera') {
  if (this._useIso && this._useIso !== null) {
    this.info.media.requestInfo.rangeClock = this.seekingTime.replace(...);
  }
  // legacy: non-iso camera branch is a no-op (commented out)
}
```

— the non-ISO branch is dead code, preserved verbatim from the original legacy implementation.
Nothing in either `src/shared/` or `src/shared-v2/` ever set `useIsoTimeFormat` (confirmed by grep —
`#iso_date_time_checkbox` existed in both pages' markup but had no listener in either, one of
`src/shared-v2/`'s documented "Known dead controls"), so `_useIso` stayed `null` for the entire
session and every camera playback seek resent whatever stale `rangeClock` value already happened to
be sitting there instead of the just-requested target.

Diagnosed live, not by reading source alone: the user asked for a `console.log` at the exact
`rangeClock`-assignment site in `seeking()` first (rather than guessing at a fix), which is what
surfaced `useIso: null` alongside a `rangeClock` value that decoded to the *previous* actual playback
position, not the new seek target — proving the branch was a no-op rather than merely computing the
wrong value. Fixed in `src/shared-v2/modules/videoControl.ts` (`onchangeisodatetime()`, wired to
`#iso_date_time_checkbox`'s `change` event) by writing `player.useIsoTimeFormat` for real instead of
defaulting it on automatically — the checkbox still starts unchecked (matching legacy's own markup),
so camera playback seek requires checking it manually after this fix. See
`docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior" and `docs/window-ui/SRS.md` FR-7.7.1.

## Stop during Playback sent a real TEARDOWN but never actually stopped the `<video>` tag

Reported directly by the user: clicking Stop while playing back a recording sent a real RTSP
`TEARDOWN` and received a real response (confirmed at the wire level), but the `<video>` element
kept looping its last ~2 seconds of already-buffered MSE data forever — new segments stopped
arriving (MSE wasn't being fed), yet nothing ever paused the tag or tore down its `MediaSource`.

Root-caused live, not by reading source alone: added a console trace across the entire RTSP-close
call chain (`RtspClient.ts`'s `Disconnect()` -> the `RtspResponseHandler` branch matching the
TEARDOWN response -> `clearTransport()` -> `connectionCbFunc()` -> `StreamPlayer.close()`'s
`Disconnect` callback -> `mediaRouter.terminate()` -> `VideoTagPlayer.close()`, all in the sibling
`@melchi45/rtsp-over-websocket` package) and asked the user to reproduce with it. The trace showed
`connectionCbFunc()` throwing:

```
RTSPOverWebSocket Error: invalid input parameter type, check your input parameter type
    at set startTime (...)
    at r2.onstatechange (videoControl.ts:215:33)
    at r2.dispatchEvent (...)
    ...
    at oa.connectionCbFunc (...)
```

`videoControl.ts`'s `onstatechange()` STOPPED branch (added earlier the same day, FR-6.9 v1.26) does
`player.startTime = null; player.endTime = null;` to reset a finished playback's stale range.
`endTime`'s setter has always accepted `null` for exactly this reason — but `startTime`'s setter
(`RTSPOverWebSocket.ts`) never did, an unnoticed asymmetry (`typeof v !== 'string'` threw
unconditionally for `null`, no `v !== null` escape hatch `endTime`'s check already had). Because
this assignment happens synchronously inside a `dispatchEvent` chain invoked from deep within
`connectionCbFunc()` itself, the thrown error unwound all the way back up through it — aborting the
function *before* it ever reached the `responseDisconnectCallback` firing code near its end, which is
what `StreamPlayer.close()` awaits before calling `mediaRouter.terminate()` (i.e. the actual
`<video>`/`MediaSource` cleanup, `VideoTagPlayer.close()`). The RTSP layer had genuinely finished
(TEARDOWN sent, response received, `currentState` transitioned) — the break was entirely downstream
of that, in an event-dispatch side effect nobody expected to be able to throw.

Two fixes, one in each repo:
- `@melchi45/rtsp-over-websocket`'s `startTime` setter now accepts `null` (`_startTime`'s type
  widened to `string | null | undefined`), matching `endTime`'s existing, correct behavior — see that
  package's own `MEMORY.md`.
- `videoControl.ts`'s STOPPED branch now also gates the `startTime`/`endTime` reset on
  `playType === PLAYBACK` (Live never sets these fields, so there's nothing to reset) and wraps it in
  its own `try`/`catch` — the exact same defensive pattern this branch's own
  `#timestamp_date`/`#timestamp_time` `.remove()` calls already use, documented right above it in
  `docs/window-ui/SRS.md` FR-6.9, for the identical failure class (a throw here aborts every
  button-state reset that follows it). Belt-and-suspenders: the root cause is fixed upstream, but this
  branch shouldn't be one throw away from silently breaking Stop again either.

`connectionCbFunc()`'s own `catch {}` (silent, no logging) is what let this go unnoticed for as long
as it did — upgraded to `console.error` alongside the diagnostic trace, and left that way rather than
reverted, since a swallowed exception here has real user-visible consequences and deserves to be
loud. See `docs/window-ui/SRS.md` FR-6.9 v1.27 and `docs/window-ui/DESIGN.md` v1.38.

**Follow-up (same day, v1.28)**: once Stop was fixed to actually stop, the user asked for a small UX
change on top of it — a subsequent plain Play should resume from where Stop was clicked, not require
picking a fresh Selected Time/timeline range every time. Their first instinct was to source that
resume point from the Event Timeline's Selected Time *end* fields (`#selected_end_date`/
`#selected_end_time`) — worth noting because those track the *originally selected search range's*
end, not the actual position playback had reached when Stop was clicked; the two can diverge
significantly (dragging the FR-14 marker around, or simply letting playback run past the searched
range's own end). They self-corrected to the right source before any code was written:
`#timestamp_date`/`#timestamp_time`, the live readout `playback.ts`'s `updateTimestampReadout()`
keeps in sync with the actually-playing position on every `timestamp` event. `onstatechange()`'s
STOPPED branch now reads those two fields' `.value` *before* removing them (same line that already
did the removal), and uses `${date}T${time}Z` as the new `startTime` when both are present, `null`
otherwise (e.g. stopped before the first `timestamp` event ever arrived this session). `endTime`
stays unconditionally `null` either way, so a resumed Play plays forward indefinitely rather than
staying bound to whatever range was originally searched for. See `docs/window-ui/SRS.md` FR-6.9
v1.28 and `docs/window-ui/DESIGN.md` v1.39.

## `#speed` never reflected a device-corrected RTSP `Scale`

Reported directly by the user with a real RTSP transcript: requesting `0.75x` playback speed sent
`Scale: 0.75` in the `PLAY` request, but the device's `200 OK` response echoed back `Scale: 1` — it
had clamped/rejected the requested speed and applied a different one instead. Nothing anywhere in
`@melchi45/rtsp-over-websocket` parsed a `Scale` header off an incoming response at all (confirmed by
grep — `Scale` only ever appeared in *outgoing* request-building code), so `#speed` kept showing
`0.75x` and `player.playSpeed` kept reporting `0.75` even though the device was actually playing at
`1x` — a real, silent UI/device desync with no existing mechanism to correct it.

Fixed entirely in the sibling package (this repo only adds a listener):
- `RtspClient.ts`'s `parseRtspResponse()` now parses a `Scale` header the same way it already parses
  `Session`/`Transport`/`RTP-Info` (`RtspResponseData.Scale`), threaded through
  `RtspClientErrorEvent.scale` into the three `RtspResponseHandler()` branches that represent a real
  `PLAY`-method response ("RTSP Play Streaming", "RTSP Seek Streaming" — covers seek/speed/forward/
  backward alike — and "RTSP Resume Streaming"; the `PAUSE`-method branch is untouched).
  `RTSPOverWebSocket.ts`'s `onRTSPOverWebSocketError()` `'0x0000'` case self-corrects `_playSpeed`
  from it when present and different from the requested value, then dispatches a new `changespeed`
  custom element event — matching this class's existing `change<Property>` pattern (`changetimezone`,
  `changeport`, etc.).
- The numeric-value -> named-speed-entry lookup previously inline in `set playSpeed(v)` was extracted
  into a private `resolvePlaySpeedEntry()` (legacy truncation quirks preserved verbatim) so the
  self-correction path can resolve the device's reported value without going through the public
  setter, which would re-send the request via `speed()` and just create a request/response loop —
  the self-correction must be silent from the RTSP layer's perspective, only observable locally.
- `wisenet-camera-discovery`'s `playback.ts` gained `onchangespeed()`, wired in `playerEvents.ts`
  next to `changetimezone`/`changeport`, updating `#speed`'s displayed value to match. See
  `docs/window-ui/SRS.md` FR-7.5 v2.23 and `docs/window-ui/DESIGN.md` v1.40.

## Double-clicking an Event Timeline item during playback seeked to the wrong time, and Selected Time never updated

Reported directly by the user with a console trace: double-clicking a 4-minute event
(`17:11:51`-`17:15:55`) while playback was already running seeked to `17:18:39` -- outside the
event's own range entirely -- and `#selected_start_date`/etc. (and `player.startTime`/`endTime`)
stayed on the previous, unrelated range instead of reflecting the double-clicked event.

Two independent bugs combined to produce this:

- `src/component/event-timeline/event-timeline.ts`'s `handleItemOrTrackActivation()` computed the
  double-click's `time` from `rowsContainer.getBoundingClientRect()` without subtracting
  `ROW_HEADER_WIDTH_PX` (150px, each row's label column) first -- every other pixel/ratio
  conversion in the file does. Since `rowsContainer`'s own bounding rect spans the label column
  *and* the track, this shifted every computed `time` later within the current zoom window by
  roughly (header-width / total-width) of its span -- large enough, at real window widths, to land
  well past a double-clicked item's own end.
- `src/shared-v2/modules/playback.ts`'s `onSelect` (which sets `startTime`/`endTime`/Selected Time
  from a clicked item) bails out entirely while `readyState === PLAYING` -- correct for a plain
  click (Selected Time is a pre-play config panel), but `onDoubleClick` had nothing to compensate:
  it only ever computed a `seekingTime` from the (buggy) pixel `time`, with no path back to the
  actually-clicked item at all.

Fixed on both sides:

- `mountEventTimeline()`'s `onDoubleClick` callback gained a second, optional argument -- the
  matched `EventTimelineItem` when the double-click landed on one -- alongside a corrected `time`
  computation (subtracts `ROW_HEADER_WIDTH_PX` like everywhere else does).
- `playback.ts` extracted `onSelect`'s body into `applyItemToSelectedTime(item)`; `onDoubleClick`
  now calls it too whenever the widget hands back an `item`, and seeks using that item's own
  `start` instead of the pixel-derived `time`. A double-click on empty track space (no item under
  the cursor) is unaffected -- still seeks using `time` as before, now just computed correctly.

See `docs/event-timeline-component/SRS.md` FR-8 v2.14/DESIGN.md v2.10 and `docs/window-ui/SRS.md`
FR-7.6 v2.24/DESIGN.md v1.41.

## Event Timeline's per-row Hide button removed; the overview row's collapse button retargeted a third time

Requested directly by the user, two changes to `src/component/event-timeline/event-timeline.ts`:

- The per-row "Hide"/"Show" toggle button (every row, overview and detail alike, `setRowHidden()`/
  `hiddenRowIds`) is removed outright -- no replacement, no `EventTimelineController` API added in
  its place. `.event-timeline-hide-btn`/`.event-timeline-row-hidden` are gone from
  `event-timeline.css` too.
- The overview ("ALL EVENTS") row's own `.event-timeline-collapse-btn` no longer collapses that
  row's own track at all -- it now collapses/expands `.event-timeline-rows` (the detail-rows
  container), hiding every per-Rule row at once while "ALL EVENTS" itself stays visible either way.
  The `.event-timeline-overview-collapsed` class/CSS is gone; `.event-timeline-rows-collapsed`
  (applied to `.event-timeline-rows` itself, not the overview row) replaces it.

Worth remembering: this is the **third** time this exact button's behavior has changed direction
(see the entry above, "Event Timeline row titles didn't line up..." -- v2.3 kept the overview
track's highlight visible while collapsed, v2.9 made the whole track fold instead). This time the
button doesn't touch its own row's track at all any more -- it was reinterpreted as "collapse
*everything below* ALL EVENTS," not "collapse ALL EVENTS itself." Check `docs/event-timeline-
component/SRS.md`'s history table (currently v2.15) before assuming any of the earlier behaviors
still apply.

See `docs/event-timeline-component/SRS.md` FR-3/FR-10 v2.15, DESIGN.md v2.11, TC.md v1.12, and
PRD.md v2.1.

## `#speed` still showed a stale speed after the v2.23 device-Scale self-correction fix

A follow-up to "`#speed` never reflected a device-corrected RTSP `Scale`" above. Reported directly
by the user with another real RTSP transcript, `Scale: 1.000000` requested and echoed back in the
`200 OK` this time -- not a clamped/rejected value, plain normal-speed playback -- yet `#speed`
still showed `0.25x`. Tracing the entire v2.23 callback chain end-to-end (`RtspClient.ts`'s `Scale`
header parsing -> the unconditional `errorCallbackFunc` call in the matching `RtspResponseHandler()`
branch -> the direct, unwrapped `info.callback.error` reference threaded through
`StreamPlayer.ts`/`RtspClient.SetErrorCallback()` -> `onRTSPOverWebSocketError()`'s `'0x0000'` case)
found no dropped step anywhere -- `error.scale` reliably arrives intact.

The actual bug was in `src/shared-v2/window.html`, not the callback chain: `#speed`'s `<option>`
list had no `selected` attribute on any entry, so a native `<select>` defaults to whichever
`<option>` comes first in DOM order -- `0.25x`, not `1x`. That default silently disagreed with
`RTSPOverWebSocket.ts`'s own internal `_playSpeed` default (`speed_1x`, value `1`). Since v2.23's
self-correction only dispatches `changespeed` when the device's echoed `Scale` *differs* from
`_playSpeed`, a fresh page load or a brand-new playback open -- where the device predictably echoes
back `Scale: 1`, matching `_playSpeed`'s already-`1` default -- never produced a mismatch for it to
catch. `#speed`'s wrong HTML-level default was therefore never touched by any code path, and stayed
on `0.25x` indefinitely regardless of how many times a correctly-`1x` PLAY response came back.

Fixed with one attribute: `<option value="1">1x</option>` now carries `selected`, matching
`_playSpeed`'s own programmatic default. `src/shared/window.html` has the identical missing-
`selected` issue in its own `#speed` markup -- left as-is, since that tree is untouched by this
reimplementation (see CLAUDE.md).

See `docs/window-ui/SRS.md` FR-7.5 v2.27 and `docs/window-ui/DESIGN.md` v1.44.

## Channel change during Playback stopped refreshing the Calendar — an unguarded `stop()` call aborted the rest of the reset function

Reported symptom: after switching `#channel` while in Playback + SUNAPI-on mode, `recording.cgi`'s
`msubmenu=calendarsearch` request (the Calendar's highlighted-recorded-days refresh) never fired at all —
confirmed by the user watching network traffic directly.

Root cause: `playbackCalendar.ts`'s `resetPlaybackSearchStateForChannelChange()` (called unconditionally from
`device.ts`'s `changechannel()`) calls `state.getSelectedPlayer().stop()` partway through, unguarded, followed
by the Calendar-refresh steps (`runMonthSearch()` etc.) later in the same function — all inside one shared
`try`/`catch` at the function's own top level. `RTSPOverWebSocket.stop()` throws `RTSPOverWebSocketError` 0x1000
("player object is not exist") whenever the element's internal `player` instance hasn't been created yet — which
only happens lazily inside `play()` — so changing channel *before ever clicking Play* for the currently selected
device (e.g. picking a channel while just browsing the Calendar, never having started playback) threw here, and
the function's own outer `catch` swallowed it silently, skipping every step written after `stop()` — including
the `getCalendarSearch()` re-fetch that was supposed to refresh the Calendar for the new channel.

This is the same general failure class as several fixes already made this session on the
`@melchi45/rtsp-over-websocket` side (an unguarded call that can throw, sitting mid-function, silently aborting
every step written after it) — just on this repo's own calling code this time, not the vendored player library.

Fix: wrapped the `stop()` call in its own local `try`/`catch` (logging and continuing) so a harmless "nothing to
stop yet" failure can't abort the rest of the channel-change reset. Matches this codebase's existing pattern for
"a throw here would abort every step below it" bugs — see `videoControl.ts`'s `onstatechange()` STOPPED-branch
guards (FR-6.9).

See `docs/window-ui/SRS.md` FR-7.8.6 v2.28 and `docs/window-ui/DESIGN.md` v1.45.

## `#iso_date_time_checkbox`/`player.useIsoTimeFormat` removed — the underlying property no longer exists

FR-7.7.1 (v2.19) originally wired this checkbox to work around a real camera drag-seek bug in
`@melchi45/rtsp-over-websocket`'s `seeking()`. DESIGN.md v1.37 already established the actual fix
landed entirely in that package, not in this checkbox's wiring, which stayed "correct but no longer
load-bearing." A further review this session (the user asking "isn't `_useIso` unnecessary?" while
auditing that package's `rangeClock`/`generateRTSPURL()` construction for possible consolidation)
found `_useIso === true` was a dead `// TODO: camera iso time style generate (legacy: unimplemented)`
stub in `generateRTSPURL()`'s camera branches — checking this box could produce a URL with no
start/end embedded in the path at all — and its only real nvr-side effect (millisecond-fraction
inclusion in the outgoing `rangeClock`) had no known real-device rationale.

`@melchi45/rtsp-over-websocket` removed `_useIso`/`useIsoTimeFormat` entirely and made every former
`false`-branch site behave the way `true` always did (see that package's own `MEMORY.md`). With the
underlying property gone, `#iso_date_time_checkbox`/`onchangeisodatetime()` (`videoControl.ts`) are
removed from `src/shared-v2/` — there is nothing left for them to control. `src/shared/`'s own copy of
this checkbox was never wired to anything to begin with (confirmed by grep, same as always) and stays
untouched, per this repo's own out-of-scope convention for that tree.

See `docs/window-ui/SRS.md` FR-7.7.1 v2.29 and `docs/window-ui/DESIGN.md` v1.46.

## Frame-step buttons crashed on a null player mid-stream — root cause was in `@melchi45/rtsp-over-websocket`, fix landed on both sides

Reported by the user from a live browser console trace: clicking `#forward` (FR-6.11) repeatedly
during camera playback eventually threw `TypeError: Cannot read properties of null (reading
'forward')`, surfacing in this repo at `videoControl.ts:68`'s `forward()` catch block, but rooted
several layers down in `@melchi45/rtsp-over-websocket`'s `MediaRouter.ts`. The user also noticed
Pause/Resume flipping to "playing" state around the same crashes — a real but separate symptom
(the camera's own Play/Pause ACKs for the forward-then-auto-pause step-request pair), not the cause;
see that package's own `MEMORY.md` entry for the full trace connecting the two.

Root cause: `MediaRouter.ts`'s `onWaiting()` (RTP-packet-loss handler) can `close()` and null its
internal player at any time video packets are reported lost (privacy/covert-mode teardown, gated on
`supportCovertAndOff`) — independent of the step-request state machine `forward`/`backward` reason
about. Those two `sendCommandData()` cases used a non-null assertion instead of a guard, so a step
click landing in that window crashed instead of no-op-ing.

Fixed in `@melchi45/rtsp-over-websocket` (both halves needed, not just the null-guard): the
`forward`/`backward` cases now guard on `player !== null` like every sibling case; separately,
`onWaiting()`'s `0x0107` notice now carries a `playerClosed: boolean` field, forwarded onto the
public `'waiting'` DOM event. This repo's half: `videoControl.ts`'s `onWaiting()` (previously a
debug-log-only no-op — FR-6.10) now disables `#forward`/`#backward` when it sees
`waiting.detail.playerClosed === true` for `media === 'video'`. No matching re-enable was added
here — the next `'statechange'` `PLAYING` event (already handled by `onstatechange()`'s existing
FR-6.9 logic once a new frame recreates the decoder) already re-enables both buttons for
`PLAYBACK`, so nothing else needed to change on this side.

See `docs/window-ui/SRS.md` FR-6.11 (this session's addendum) and `docs/window-ui/DESIGN.md`'s
"Deviations from legacy behavior" for the `src/shared-v2/`-side detail, and
`@melchi45/rtsp-over-websocket`'s own `MEMORY.md`/`docs/player/03-mediaSession-core-video.md` for
the underlying library fix.

## Frame-step buttons still flooded overlapping `forward()` calls after the null-crash fix above — rapid clicks/held-key repeat race a single shared step state machine

Direct same-day follow-up to the entry above, from a second live console trace taken right after
that fix shipped: the null-player `TypeError` was confirmed gone, but the trace showed a new
pattern — dozens of `[forward] request` log lines per second for several seconds straight,
`currentTimestamp` advancing by only ~50-100ms between each. Too fast and too regular to be
discrete human clicks; almost certainly a focused `#forward` button's held-key auto-repeat (Chrome
re-fires `click` on each repeated keydown while Space/Enter is held on a focused `<button>`), or
rapid manual re-clicking during testing.

Asked the user whether this was intentional stress-testing or a real problem to fix; they asked
for a fix rather than treating the flood as expected. Root cause: `@melchi45/rtsp-over-websocket`'s
`MediaRouter.ts` step state (`stepFlag`/`stepCmd`/`stepStatus`) is a single machine shared between
`forward()` and `backward()`, not one per direction — nothing in this repo's `videoControl.ts` (or
that library) previously stopped a second click from firing while a step was still in flight, so
overlapping calls could stomp which direction the in-flight step resolves as, and in the worst case
(held key) queue up an unbounded RTSP request flood.

Fixed entirely on this repo's side (no `@melchi45/rtsp-over-websocket` change needed this time):
`videoControl.ts`'s `forward()`/`backward()` now disable both `#forward`/`#backward` immediately
after a *successful* call — placed after the call, not before or in the `catch`, so a click
rejected for the wrong `playType` (still throws) never leaves the buttons stuck disabled with no
event left to re-enable them. Re-enabled by `onstatechange()`'s `STEP` case (this step actually
completed — previously only touched `#resume_button`/`#capture_button`/`#capture2_button`) or its
existing `PLAYING` case (already covers the v2.31-fix's stalled/player-teardown path above, so no
separate handling was needed there).

See `docs/window-ui/SRS.md` FR-6.11/FR-6.10 v2.32 and `docs/window-ui/DESIGN.md` v1.49.

## The debounce above still let a null-player crash through — an unrelated Pause ack could re-enable step buttons mid-buffer-refill, closed with a dedicated player-availability event

Direct same-day follow-up, from a fresh live console trace taken right after the debounce fix
above shipped: `backward()` still hit `Cannot read properties of null (reading 'backward')`, this
time after five successful backward steps and an RTSP `'Pause'` ack.

Root cause, worked out with the user: the debounce (disable-on-click, re-enable-on-STEP/PLAYING)
only closes the race *between a click and its own step's completion*. It does nothing about a
*second*, independent race: a step's own auto-`pause()` (`onRTSPOverWebSocketStep('complete')`,
`@melchi45/rtsp-over-websocket`) triggers a real PAUSED ack, and `onstatechange()`'s PAUSED case
*legitimately* re-enables the step buttons on any PAUSED (needed so a user who manually pauses,
not mid-step, can still start stepping) — but that PAUSED ack can arrive while a *separate*,
still-in-flight buffer-refill re-seek (triggered by an *earlier* step exhausting its local frame
buffer, via the same `stepRequestCallback('request', ...)` mechanism the very first click's
`stepRequest()` uses — not "first click only," as `@melchi45/rtsp-over-websocket`'s own docs
previously undersold it) still has `MediaRouter.player` null. There is no ordering guarantee
between two independently-timed async completions, so no amount of gating on `'statechange'`
readyState alone can close this — confirmed by asking the user directly whether the null-player
window itself could be eliminated: not at the object level (a new decoder can only be constructed
once new stream data confirms its parameters), so the fix instead had to make the *UI* provably
race-free regardless of event ordering.

Fixed with a new signal from `@melchi45/rtsp-over-websocket`: `MediaRouter.ts`'s `player`
getter/setter now fires a `playerAvailabilityCallback` on every null <-> non-null transition
(covering *both* ways it goes null — `onWaiting()`'s covert-mode teardown, and `initVideoPlayer()`
from `stepRequest()`/the `resume`/`seek` commands — since every internal assignment already went
through this one setter), forwarded as a new public `'playerstatechange'` DOM event. This repo's
`videoControl.ts` tracks it as a module-level `playerAvailable` flag (`onPlayerStateChange()`) and
routes every place that would enable `#forward`/`#backward` (`onstatechange()`'s PLAYING/PAUSED/
STEP cases) through a new shared `updateStepButtonsEnabled(playType)`, which only enables when
`playerAvailable && playType === PLAYBACK` — a plain synchronous check at the moment of each
enable attempt, not a race between two event streams. The earlier v2.31 fix's `onWaiting()`-
specific `playerClosed` disable was removed as fully redundant (same underlying setter call now
covered generically, and more correctly — the old special-case had no protection against a later
PAUSED/PLAYING/STEP re-enabling before the player actually came back).

See `docs/window-ui/SRS.md` FR-6.11/FR-6.10 v2.33 and `docs/window-ui/DESIGN.md` v1.50, and
`@melchi45/rtsp-over-websocket`'s own `MEMORY.md` for the library-side signal.

## Step buttons could still get stuck disabled after the player-availability fix above — added a frame-render fallback instead of chasing event ordering further

Direct same-day follow-up, reported by the user in plain terms: "Forward/Backward 버튼이
disabled 되고 영상이 보였는데도 여전히 disabled 입니다. 영상이 보이면 다시 해제 해야 합니다."
(the buttons got disabled and stayed that way even once video was visibly playing again).

The v2.33 fix (`playerAvailable`, sourced from `'playerstatechange'`) is correct in principle, but
depends on `'playerstatechange'`/`'statechange'` events being processed in a particular relative
order across two independently-dispatched event streams — exactly the class of problem v2.33 itself
was fixing between PAUSED and player-availability. Chasing this further with *more* event-ordering
logic would just relocate the same risk rather than remove it.

Fixed instead with a self-correcting fallback that doesn't depend on ordering at all:
`ontimestamp()`'s (`playback.ts`) `'playback'` case now calls a new `onPlayerFrameRendered(playType)`
(`videoControl.ts`) on every rendered frame, which unconditionally forces `playerAvailable` back to
`true` and re-runs `updateStepButtonsEnabled()`. The reasoning: a frame actually being decoded and
rendered is direct, first-hand proof a live player instance exists *right now* — stronger and
simpler evidence than any inference from a sequence of state-change events, and impossible to get
out of order relative to itself. This is additive, not a replacement — `onPlayerStateChange()`
still does the prompt disabling the moment the player actually goes away; this only ever pulls the
flag back to `true`, and only when there's real proof.

See `docs/window-ui/SRS.md` FR-6.11/FR-6.10/FR-7.7 v2.34 and `docs/window-ui/DESIGN.md` v1.51.

## Event Timeline's channel filter, added to fix a reported "cross-channel leak," turned out to be hiding real data -- reverted after a second look at real device data

Direct same-day follow-up. The earlier fix at `docs/window-ui/SRS.md` FR-7.6 v1.19/v1.25/v2.12
(`resolveEventLabel()`/`eventAppliesToChannel()` in `playback.ts`, `populateRuleSelect()`'s own
channel filter in `playbackCalendar.ts`) was built on a specific real-device report: querying
Channel 1's Timeline returned `Results[]` rows for `Rule5`/`Rule6`/`Rule8`/`Rule9`, Rules configured
(per `eventrules.cgi?msubmenu=dynamicrules`) on Channel 2. That was read as the device leaking a
different channel's events into the wrong query, so both the Rule dropdown and the rendered
timeline were filtered down to only the currently-selected channel's own Rules.

The user came back with the full `eventrules.cgi?msubmenu=dynamicrules` response for the device in
question (9 Rules: `Rule 0-3` on CH1 — EFD 1/2, MD 1/2 — `Rule 4-8` on CH2 — TD 1/2, Diff 1, MD 1/2)
and a live screenshot, and confirmed directly: those CH2-configured Rules showing up while CH1 was
queried are not a leak to filter out — they're real events that belong on CH1's own rendered
timeline. The device in question is a dual-sensor (optical + thermal) camera where both logical
channels share one physical recording/timeline; a Rule's *configured* channel (which lens/sensor
triggers it) is unrelated to which channel's Timeline query surfaces its results.

Reverted across three places: `resolveEventLabel()` now matches a `"Rule<N>"` Type to its
`RuleName` by Rule number alone, no channel check; `eventAppliesToChannel()` (the
`Results[]`-filtering helper) is deleted outright, so `updateTimeline()` renders every result the
device returns; and `populateRuleSelect()`'s Rule dropdown lists every configured Rule regardless
of channel, not just the selected one. `refreshRuleSelectForChannelChange()` still re-fetches on
channel change (kept for parity with `resetPlaybackSearchStateForChannelChange()`'s existing reset
ordering), even though the resulting list no longer actually differs by channel.

The lesson: a plausible-looking "cross-channel leak" diagnosis, even one that matched a real,
reproducible symptom, was wrong about *which* side was buggy — the device's actual behavior (shared
timeline across sensor channels) was correct, and the client-side filter added to "fix" it was the
real bug. Confirming against the device's own configuration data (the full Rule list, not just the
one symptom) before filtering is what caught it.

See `docs/window-ui/SRS.md` FR-7.6/FR-7.8.2 v2.35 and `docs/window-ui/DESIGN.md` v1.52, and
`docs/event-timeline-component/`'s own point-marker fix earlier the same day for the unrelated CSS
bug found while investigating this same screenshot.

## Event Timeline point (diamond) markers drew 5px right of their real time — vertical centering existed, horizontal did not

Reported directly by the user, from a real device's Timeline response and a screenshot: zero-
duration events (`StartTime === EndTime`, e.g. instantaneous Rule triggers) render as a small
rotated-square "diamond" marker (`event-timeline.ts`'s `buildItemEl()`, `isPoint` branch) rather
than a bar, and at a high zoom level (the reported case was ~x32) their positions visibly didn't
line up with the underlying data.

Root cause: `buildItemEl()` sets the point marker's `left` to the item's exact time (`timeToRatio(
item.start, ...) * widthPx`), same as a bar item's left edge. But unlike a bar, a point marker is a
fixed 10px×10px box meant to be *centered* on that time, not left-aligned to it.
`.event-timeline-item-point` (event-timeline.css) already did this correctly on the vertical axis
(`top: 50%; margin-top: -5px;`) but had no horizontal counterpart — no `margin-left: -5px;` — so
`left` landed on the box's left edge, and the marker's actual visual center (what a user reads as
"the event's time") sat 5px to the *right* of the real time. Bar items were unaffected — their
`left`/`width` are both computed from real start/end edges, not a fixed centered box. The pattern
this was missing already existed elsewhere in the same file for the same reason:
`.event-timeline-custom-time-hit` (the current-time marker's drag hit-target) uses `margin-left:
-3.5px` specifically so its own `left` targets the exact playhead position despite being wider than
1px.

Fixed by adding the missing `margin-left: -5px;` to `.event-timeline-item-point`.

See `docs/event-timeline-component/SRS.md` FR-3 v2.16, `DESIGN.md` v2.12, and `TC.md` TC-21.

## `#forward`/`#backward` stuck disabled forever on some cameras — real fix landed in `@melchi45/rtsp-over-websocket`

Reported live: after stepping, `#forward`/`#backward` never re-enabled, with no crash and no
RTSP-level error visible in either the console or `#rtsp`. The root cause was entirely on the
`@melchi45/rtsp-over-websocket` side — `StepBufferList.setBufferingLength()` never guarded against a
`NaN` input (a camera whose SDP has no optional `a=framerate:` line leaves `videoInfo.framerate`
`undefined`, and `undefined * 4` propagated as `NaN` forever, since `NaN` fails every clamp
comparison) — so a step's local frame buffer could never reach its (nonsensical, unreachable)
target size, `stepStatus` never reached `'complete'`, and the `STEP` statechange this app's own
`updateStepButtonsEnabled()` relies on to re-enable the buttons never fired. See that package's own
`MEMORY.md` for the full chain.

Temporary `console.log` diagnostics were added to `videoControl.ts`'s `onPlayerStateChange()`,
`onPlayerFrameRendered()`, and `onstatechange()`'s `STEP` case while investigating (real
`console.log`, not `changedebug()` — that only writes to the `#debug` textarea, invisible unless
that panel is open, so it wouldn't have shown up in the console trace the user was pasting). Left in
place for now, same reasoning as the upstream package's own diagnostics — cheap to keep, worth
confirming the real fix against the actual reporting device before stripping them.

## Mobile layout: `#left_panel`/`#right_panel`'s desktop 30/70 split doesn't fit a phone-width viewport

Requested directly by the user ("모바일에 맞게 레이아웃을 수정해야 합니다 ... 더 공간을 효율적으로
사용하는 레이아웃으로 수정해줘"), scoped after asking a clarifying question (`AskUserQuestion`) to
confirm the target was `src/shared-v2/`'s window UI and that the whole layout — not one specific
panel — was in scope.

`css/window.css`'s desktop layout (`#left_panel`/`#right_panel`, "Layout" section) pins both to a
fixed 30/70 `position: absolute` side-by-side split with a `#drag` resize handle. That split, plus
several fixed-`min-width` panels inside it, don't fit a phone-width viewport: 30% leaves the video a
sliver too narrow to read, and several controls areas either overflow uncontained or squeeze
illegibly. Added one `@media (max-width: 768px)` block each to `css/window.css`, `css/table.css`,
and `src/component/event-timeline/event-timeline.css` — CSS-only, no HTML/TS changes. Full rule list
in `docs/window-ui/DESIGN.md`'s new "Mobile layout" section (and the matching History entries there,
in `docs/window-ui/SRS.md` (new NFR-1), and in `docs/event-timeline-component/DESIGN.md`).

**Real bug found while verifying with a live Playwright screenshot at a 390px viewport (not just
reading the CSS): `#live_control`'s button group (Play/Stop/Pause/Resume/Download Img./Capture)
overflowed 132px past the viewport edge uncontained**, once `#left_panel`/`#right_panel` dropped
`overflow: auto` for `overflow: visible` (correct for the new stacked layout, but it stopped
clipping/scrolling anything that overflows within it). Root cause: `.field-row` already wraps its
`.field` children, but a single `.field` can itself contain a whole button group with no
`flex-wrap` of its own — fine on desktop where there's enough width, not at phone width. Fixed with
one more mobile-only rule, `.field { flex-wrap: wrap; }`, which fixes every such group at once
rather than special-casing `#live_control`. Confirmed fixed by re-screenshotting and checking
`document.documentElement.scrollWidth === document.documentElement.clientWidth` (390) both on the
default page and with SUNAPI on + Playback selected (the Calendar + Event Timeline row visible).

**Verified the equivalence suite's failures are pre-existing, not a regression**, before trusting a
first full run that showed 13 failures: `git stash`-ed just the 3 CSS files (reverting to the
pre-change baseline), rebuilt, and reran two of the failing spec files
(`session-device-profile.spec.ts`, `video-playback-audio.spec.ts`) — the identical 7 tests failed
with the exact same `#search_overlapped_id` timeout/"Target page ... closed" cascade, with zero CSS
changes in play (the `@media (max-width: 768px)` rules cannot fire at Playwright's default
1280×720 viewport regardless). Confirms these are a systemic pre-existing issue unrelated to this
change (most likely something upstream in the mock-SUNAPI flow — not investigated further, out of
scope for this change) rather than something this pass broke. `git stash pop` restored the mobile
CSS changes afterward.

See `docs/window-ui/DESIGN.md`'s new "Mobile layout" section for the full rule list.

## `gettimezonestring()`'s half/45-minute GMT offset bug (`src/shared-v2/` only)

`src/shared/window.ts`'s original `gettimezonestring()` (line ~2689) and `src/shared-v2/modules/
helpers.ts`'s port of it both built a SUNAPI-ready `±HH:MM` offset string by pattern-matching the
input rather than actually computing minutes. The "is this a 30-minute zone" regex
(`/\d*.?(\w{2})?/`) has every component optional, so it matches literally any string including the
empty one — the `"30"` branch it guarded was unreachable dead code, and every half-hour-offset
timezone (GMT+05:30, GMT-03:30, GMT+09:30, ...) silently rendered with `:00` minutes. Positive
offsets also came out with no `:` separator at all (`+0500`, not `+05:00`) since the original only
added the colon in the zero/negative branch. This fed straight into `moment(...).utcOffset(...)`
in `playback.ts`'s `formatManualSearchTime()`/`formatTick()` and `playbackCalendar.ts`'s
equivalent, so selecting a half-hour timezone silently shifted real SUNAPI search queries by up to
30 minutes.

A previous session had already found this (see the comment history at `helpers.ts`) but
deliberately preserved it bug-for-bug, since it wasn't listed in `docs/window-ui/DESIGN.md`'s
"Deviations from legacy behavior" and the equivalence-testing convention is to not "fix" undocumented
differences. The user later pasted a full Windows 101-entry GMT timezone list and asked directly
how to make `_gmt` (which behaved like a plain int) support real GMT offsets, which is the trigger
to actually fix it. Rewrote `gettimezonestring()` to compute `HH`/`MM` straight from the fractional
hour value (`Math.floor`/remainder×60) instead of regex-sniffing the input — correct for any
offset, not just 30-minute ones. Also fixed `device.ts`'s camera-reported-timezone parser (the
`dateInfo.TimeZoneIndex` branch), which had the same class of bug: it added a flat `+0.5` for any
non-zero minute part, which is wrong-signed for negative offsets (GMT-03:30 became `-2.5`, not
`-3.5`) and indistinguishable between 30- and 45-minute zones; now computed as a sign-aware
`hours + minutes/60`. Added the one 45-minute zone missing from `window.html`'s `#timezone` list
(`GMT+05:45`, Kathmandu, `value="5.75"`).

`src/shared/window.ts`'s original is left with the bug untouched — it's a frozen source tree per
repo convention, and this fix is `src/shared-v2/`-only. Checked `tests/window-ui-equivalence/`'s
TC-11 (the only spec touching `#use_gmt`/`#timezone`) before changing anything: it only asserts
`#timezone`'s own `value`/`disabled` DOM state, never the resulting query string, so this fix
needed no test rewrite — just a DEVIATION note added to TC-11's row and DESIGN.md's deviations
list so a future test targeting the query string itself doesn't get written expecting parity with
the legacy page. See `docs/window-ui/DESIGN.md` v1.56 and `docs/window-ui/TC.md` v2.13.

## `#container`/`#left_panel`/`#right_panel`/`#drag` — dynamic aspect-ratio-driven split layout replacing the fixed 30/70 split (`src/shared-v2/` only)

Reported by the user as a plain bug first ("이 윈도우 사이즈가 변경되어도 초기값 그대로 입니다" —
the video panel's height stays at its initial value across a window resize). Root-caused via an
isolated Playwright repro (a minimal standalone HTML file, not the real app, to rule out interference
from a concurrently-running build in this same checkout — see below) before touching any real code:
`<rtsp-over-websocket>` sets `display: block` on itself once its own script runs, but never a
`width`/`height` — reasonable, since only the embedding page knows how much space it should get — and
nothing in `window.html`'s CSS gave it (or its `.video.sameRow` wrapper, whose own `height: auto`
rule sizes it to content instead of stretching) any explicit size either. The whole chain fell back
to the inner `<video>` tag's native UA-default box, a fixed size unrelated to and unresponsive to any
container/window resize — confirmed via the isolated repro (`hostComputedDisplay: "inline"` in a
naive version without the component's own `display:block`; in the real component, still a fixed
150px-class height with `display:block` present but no height anywhere in the cascade).

Before this diagnosis could turn into a fix, **the user interrupted mid-investigation and redirected
to a much larger, explicitly-specified feature** ("아니 씨발.. shared-v2의 window.html 와 window.js
만 봐...정확히 말할께" — stop, look only at shared-v2, here's the real spec): `#container` should
continuously switch between a row split (video left, Control UI right) and a column split (video top,
Control UI bottom) based on the page's own live aspect ratio at *any* size — not the existing fixed
`768px` viewport-width breakpoint — with `#drag` resizing horizontally in row mode / vertically in
column mode, and the two orientations' ratios remembered independently. Three genuinely ambiguous
design points were asked via `AskUserQuestion` rather than assumed: whether this replaces the
existing `<=768px` stacked-breakpoint mechanism entirely (yes) or coexists with it, the column mode's
default ratio (60:40 video:control — video larger, an explicit choice not derivable from anything
existing), and whether row/column ratios persist independently across orientation flips (yes) or
share one value.

**Explicit scope constraint, taken literally: `src/shared-v2/` only, nothing in `@melchi45/
rtsp-over-websocket` or `src/shared/`.** This ruled out the "obvious" component-level fix for the
original height bug (a `:host`-equivalent default size in `RTSPOverWebSocket.ts`'s own injected
CSS — moot anyway, since that component appends styles to `document.head` in light DOM, not a real
shadow root, so `:host` wouldn't even apply) and, more importantly, ruled out editing
`css/window.css`/`window.html`'s existing `#container`/`#left_panel`/`#right_panel`/`#drag` rules in
place — that file is re-exported unmodified from `src/shared/css/` and linked by *both* `window.html`s
(confirmed via `docs/window-ui/PRD.md`'s Non-Goals / `docs/window-ui/DESIGN.md`'s "module structure"),
so an in-place edit would have changed `src/shared/`'s own page too. Solved by adding a brand new,
`src/shared-v2/`-only stylesheet (`src/component/split-layout/split-layout.css`, linked from
`src/shared-v2/window.html` only, immediately after `css/window.css`'s own `<link>`) whose
plain-`#id`-selector rules win the cascade over `window.css`'s by document order alone (equal
specificity, later position — `<link>` stylesheets always apply in document order regardless of
fetch timing or the meaningless `async` attribute on `<link rel="stylesheet">`) — the same
"supersede via a later file, don't edit the shared one" pattern `event-timeline.css` already
established for the Playback timeline widget. `scripts/build.js`'s `buildSharedV2()` needed a new
explicit `copyFile()` for it in two places (the shared-v2-preview assembly, and the overwrite loop
onto `dist/chrome-extension/`/`dist/nodejs/examples/public/`) — a brand-new shared-v2-only asset,
unlike `switch.css`/`disclosure.css`, isn't reachable by any existing copy step.

**DOM restructuring: `#drag` moved out of `#right_panel` to be a real flex sibling.** The original
(`src/shared/window.html`-derived) markup nests `#drag` as `#right_panel`'s first child, positioned
to visually straddle the panel boundary via `margin-left: -3px` — only workable because
`#right_panel` was absolutely positioned with a known `left` edge. For a flexbox row/column layout,
`#drag` needed to be a genuine sibling of `#left_panel`/`#right_panel` under `#container` so its own
`flex-basis` (6px) directly *is* its visible width/height, no positioning hack required. Confirmed
safe before moving it: grepped all of `src/shared-v2/` for `left_panel`/`right_panel`/`#container`
references — only `discovery.ts` (the old drag handler itself, since removed) touched any of them, so
nothing else assumed `#drag`'s old nesting.

**Two independent state fields, one `applyRatio()` choke point.** `state.rowSplitRatio` (default 30,
matching the legacy 30/70 split) and `state.columnSplitRatio` (default 60, per the user's explicit
choice) are separate so an orientation flip never clobbers a ratio the user deliberately set in the
*other* orientation. Every place that changes the visible split — initial `setupSplitLayout()`,
`updateOrientation()`'s re-application on every flip, and the drag handler's live updates — goes
through one function (`applyRatio()`, sets `#left_panel.style.flexBasis`) rather than three
independent call sites, so there's exactly one path that could desync the displayed split from
`state`'s own numbers.

**Two small, deliberate improvements over a straight port of the legacy drag handler, not scope
creep — this was a full rewrite, not a port:** (1) `mousemove` instead of the legacy `mouseover` for
the document-level drag-follow listener — `mouseover` only re-fires on entering a *different*
element, so it followed a fast drag far less smoothly than continuous `mousemove` does; (2) the drag
ratio is now clamped to `[10%, 90%]` — the original had no bound at all, letting a fast drag fully
collapse either panel to 0%.

**Orientation detection via `ResizeObserver` on `#container`, not a `window` `resize` listener** —
`#container`'s own box can change size for reasons a `window`-level event wouldn't fire for at all
(an extension popup/side-panel resizing independently), and observing the actual element being
measured is the more direct signal regardless of the embedding context.

**Concurrent-editing hazard hit mid-investigation, not caused by this change**: this checkout was
being actively modified by another process at the same time (uncommitted changes to `package.json`,
several other `src/shared-v2/modules/*.ts` files, and `docs/window-ui/*.md` appeared mid-session,
turning out to be the ONVIF Information debug panel work from a parallel session) — a `dist/nodejs/`
rebuild triggered mid-diagnosis raced with that other process and left `dist/nodejs/examples/public/`
briefly deleted (a `rm -rf` + reassemble step from the OTHER process's own build, not this one)
between an initial health-check `curl` succeeding and a follow-up Playwright run failing with
`ENOENT`. Solved by switching the live-verification technique to a from-scratch, dependency-free
temporary HTML file (`/tmp/gmtfix/repro.html`) for the *initial* isolated diagnosis (proving the
"unstyled custom element" theory in complete isolation from the real build), then re-running
`node scripts/build.js node`/`shared-v2` once before the *final* verification against the real app —
worth remembering generally: when a file that was just confirmed to exist suddenly 404s/ENOENTs in a
shared checkout, suspect a concurrent build racing the filesystem before suspecting your own last
edit.

**Verified**: `npx tsc -p src/shared-v2/tsconfig.window.json --noEmit` clean. Live Playwright
verification against the real built app (not just the isolated repro) confirmed, in one continuous
run: landscape (1200×800) renders row-mode with the pre-existing ~30% split and `<rtsp-over-websocket>`
correctly tracking `#left_panel`'s own live width/height (the original reported bug — height no
longer stuck at its initial value); resizing to portrait (800×1200) flips to column-mode with a ~60%
split and the video on top; dragging `#drag` vertically in portrait mode changes the split live;
resizing back to landscape restores landscape's own *original* 30% ratio, not the ratio just set
while dragging in portrait — confirming the independent-per-orientation memory works exactly as
specified. (`<rtsp-over-websocket>` no longer *stretches* to fill `#left_panel`'s full box, though —
see the follow-up below, requested right after this verification.) See `docs/window-ui/DESIGN.md`'s
"FR-2.6: Dynamic split layout" section for the full design writeup, and `docs/window-ui/TC.md`'s
TC-48–TC-51.

### Follow-up, same feature, same day: video positioned (centered row / top-anchored column) instead of stretched to fill the panel

Requested directly by the user immediately after the above: `<rtsp-over-websocket>` should not simply
stretch to fill `#left_panel` — in row mode it should sit vertically centered within `#left_panel`'s
full height, and in column mode it should sit anchored to the top of its (now much shorter, full-
width) strip. Asked one clarifying question first (`AskUserQuestion`): since a full `width:100%;
height:100%` stretch leaves no slack space for "centered" vs. "top" to ever look different, did the
user want the video element itself to shrink to its own aspect ratio (creating slack space to
position within) rather than fill the panel? Confirmed yes.

**Implementation**: `.rtsp-over-websocket` dropped its `height: 100%` for `aspect-ratio: 16 / 9` (a
placeholder ratio, only relevant before any real stream connects) plus `width: 100%` (still tracks
`#left_panel`'s own live width). `.video`/`.video.sameRow` needed no override at all here — removed
the earlier `height: 100%` override entirely and let `window.css`'s own pre-existing `.video.sameRow
{ height: auto }` rule do the job unmodified, now that "auto" is exactly what's wanted (content-
driven height, not stretched). `#left_panel`'s own `align-items: center` (already there, needed for
nothing else) now has actual effect since its child no longer fills 100% height; a new
`#container.split-portrait #left_panel { align-items: flex-start; }` override handles column mode
(its own flex-direction is still row — only `#container`'s direction changes — so `align-items`
there is always the *vertical* cross-axis alignment regardless of `#container`'s orientation).

**Dynamic real-resolution wiring, not just a static guess.** `onResize()` (`videoControl.ts`) already
existed (wired to the player's own `'resize'` event, reporting real decoded width/height) but only
ever wrote inert `width`/`height` HTML attributes with no layout effect. Extended it to also set
`element.style.aspectRatio` — an inline style, so it overrides `split-layout.css`'s `16/9` placeholder
the moment a real stream connects, without needing to touch the CSS rule itself (cascade priority
alone handles it).

**Verified** via `getBoundingClientRect()` math, not just visual inspection: at 1200×800 (row mode),
the video's top gap and bottom gap within `#left_panel` were both exactly 299.3px (perfectly
centered); at 800×1200 (column mode), the top gap was 11.0px — exactly `#left_panel`'s own 10px
padding plus a fractional rounding pixel, i.e. flush against the top edge, not centered. `npx tsc`
clean; `npx playwright test tests/window-ui-equivalence/event-timeline.spec.ts` (all 6 tests) still
passes after this change too (see the environment-instability entry below for why an earlier attempt
at this same check looked like a regression when it wasn't).

### Follow-up, same feature, same day: a "regression" chased for over an hour turned out to be self-inflicted process/port contention, not a code bug

While verifying `tests/window-ui-equivalence/event-timeline.spec.ts` (the one spec using an unusually
tall Playwright viewport, `1280×2200`, specifically to avoid a documented nested-scroll auto-click
limitation — see that file's own top comment) against the new split layout, the *first* run showed
real-looking failures: `#channel` never became a `<select>`, with browser console logs showing
`net::ERR_ABORTED` on every SUNAPI request once Playback mode was selected. Swapping the same test's
viewport to landscape (`2200×1280`) made it pass instantly, which looked like strong, clean evidence
that column/portrait mode specifically broke something. It didn't, in the end — the real cause was
running the *diagnostic* commands themselves: repeated `node scripts/build.js shared-v2` rebuilds and
several overlapping `npx playwright test` invocations (some silently backgrounded when a Bash
tool-call's own timeout elapsed, without their child `webServer` processes — `tools/mock-sunapi-
server/`, two `tools/equivalence-test-server/` instances — necessarily terminating with them) left
multiple stale server processes fighting over the same ports (`EADDRINUSE` on 9101/9301, then later
`net::ERR_CONNECTION_REFUSED` once a diagnostic `pkill` killed a server Playwright's own
`reuseExistingServer: true` config was still relying on, out from under an in-progress test). Once
every stray `playwright`/`mock-sunapi-server`/`equivalence-test-server` process was killed and exactly
one clean, uninterrupted, back-to-back pair of runs was done (portrait then landscape, touching
*nothing* concurrently, letting Playwright's own `webServer` orchestration cold-start every server
itself) — both passed, and both took several minutes doing it (4.6 and 6.9 minutes respectively,
matching each other closely), confirming the earlier "landscape is fast, portrait is broken"
impression was itself an artifact of landscape's runs having reused already-warm servers from earlier
attempts while portrait's ran cold combined with active interference.

**How to apply**: in a test harness with its own long-lived `webServer` processes
(`reuseExistingServer: true` or equivalent), never manually kill/restart those processes while
diagnosing a *different* suspected bug, and never run a project rebuild concurrently with an
in-progress test run against that same `dist/` output — both were done here, repeatedly, while trying
to isolate what turned out to be a phantom orientation-specific bug. When a Bash tool call's own
timeout causes a long-running command to "move to background," verify its actual child processes
(`ps aux`, `lsof -i :<port>`) rather than trusting the tool's own reported exit code/output alone —
several of these background transitions here left real orphaned server processes with no visible
sign in the captured output at all (empty log, "exited with code 0" for what was actually still a
live detached process). When a suspected regression's evidence involves network-level failures
(`ERR_ABORTED`, `ERR_CONNECTION_REFUSED`, `EADDRINUSE`) rather than an application-level assertion
failure, suspect the test *environment* before the application code — and confirm by fully quiescing
every related process and re-running once, cleanly, rather than trusting a result gathered mid-chaos.

### Follow-up, same feature, same day: `#left_panel`/`#right_panel` renamed to `#video-panel`/`#control-panel` (`src/shared-v2/` only)

Requested directly by the user once the dynamic split layout feature itself was confirmed working —
a pure rename, no behavior change, scoped to `src/shared-v2/` per the same standing "don't touch
`src/shared/`" instruction that governed this whole feature. Safe to do as a clean rename specifically
*because* `split-layout.css` already fully overrides every property `css/window.css`'s own
`#left_panel`/`#right_panel` rules set (position, flex, min-width/height, margin, padding, overflow,
display, align-items — confirmed by re-reading `window.css`'s original rules side by side with
`split-layout.css` before renaming) — so once the ids no longer match anything in `window.css` for
`src/shared-v2/window.html`, nothing was silently lost; `window.css`'s own `#left_panel`/`#right_panel`
rules just become unreferenced-but-harmless for that tree, exactly like several other rules already
documented that way in `docs/window-ui/DESIGN.md`'s "Deviations from legacy behavior".

Four files changed together: `window.html`'s two `id` attributes (plus a doc-comment), every selector
in `split-layout.css` (plus its header/inline comments), every `document.getElementById(...)` call
and doc-comment in `dynamicLayout.ts` (its local `leftPanel` variable renamed to `videoPanel` too, for
consistency with the new id it now holds), and the doc-comments in `state.ts`/`videoControl.ts` that
named the old id. `css/window.css` itself (the `src/shared/`-owned file) was correctly left completely
untouched — confirmed via a live Playwright check that `document.getElementById('left_panel')`/
`getElementById('right_panel')` both return `null` on the rebuilt `src/shared-v2/` page (the old ids
are genuinely gone, not just superseded), while `#video-panel`/`#control-panel`'s live behavior
(row/column split proportions, drag-resize, the centered/top-anchored video positioning from the
immediately preceding follow-up) measured pixel-identical to before the rename.

**Documentation**: went through `docs/window-ui/DESIGN.md`'s "FR-2.6: Dynamic split layout" section
paragraph by paragraph rather than a blind find-replace — several sentences there deliberately
describe `src/shared/`'s own still-unrenamed `#left_panel`/`#right_panel`, or describe *historical*
code (the now-deleted pre-`dynamicLayout.ts` drag handler, a debugging investigation from earlier in
this same day) that was accurate to the ids that existed *at that point in time* — those were left
alone; only the paragraphs describing `src/shared-v2/`'s current, live behavior were updated to the
new ids. Same care applied to `docs/window-ui/SRS.md`/`TC.md`: History-table rows describing prior
versions kept their original id names (accurate as of *that* version), only the live requirement text
and the FR-2.6 test cases (TC-48–TC-53) were updated.

**How to apply**: when a rename touches a file that's *shared* with another tree (here,
`css/window.css`, reused unmodified by `src/shared/`), renaming the id only in the tree-specific
markup/JS/CSS (never the shared file) is safe exactly when something else *already* fully
re-overrides every property the shared file's rule for that id would otherwise contribute — verify
that before renaming, not after. In a living design doc with a lot of accumulated history, a rename
sweep needs the same "is this describing current behavior or documenting what was true at a past
point" judgment call as any other edit — a mechanical find-replace across the whole file would have
silently rewritten historical debugging notes and version-specific History entries to claim ids that
didn't exist yet at the time being described.

### Follow-up, same feature, same day: column mode's gap / double-scrollbar bug — a ratio-based `#video-panel` fighting its own content's aspect ratio

Reported directly by the user with two screenshots from a real device session: a visible dark gap
between the (correctly top-aligned) video and the "CONTROL" section below it, and — described
separately, from a different window shape — "at certain ratios, two scrollbars appear or there's
empty space between the panels." Both turned out to be the same root cause.

**Root cause**: column mode's `#video-panel` still used the same JS-set `flex-basis` percentage
mechanism as row mode (a `state.columnSplitRatio`, default 60%) — a fixed share of `#container`'s
height, completely unrelated to the video's own aspect-ratio-driven height at whatever width
`#video-panel` actually had. Whenever the reserved percentage happened to exceed what the video
needed, the leftover was the reported gap (`#control-panel` starts only after the *reserved* space
ends, not after the video's actual content ends). Whenever it fell short, the video — whose width
stays `100%` and whose aspect ratio is fixed, neither of which shrinks just because the flex algorithm
compressed the containing box — didn't actually get smaller, it just no longer fit inside
`#video-panel`, triggering `#video-panel`'s own `overflow: auto`: the second scrollbar. Column mode
never had a structural reason for a user-adjustable ratio at all — unlike row mode, where the two
panels sit side by side and a centered video genuinely can have slack on either side of a
manually-chosen column width, column mode *stacks* them, so `#control-panel` starting immediately
where `#video-panel`'s real content ends is the only version of "correct" that exists.

**First attempt, corrected before shipping**: initially set `flex: 0 1 auto` (content-sized, but
shrinkable) on `#video-panel` for column mode, reasoning that shrink would handle any leftover overflow
gracefully. Live-tested across four real (viewport, aspect-ratio) combinations before considering it
done — a habit worth calling out explicitly, since it caught the same class of self-consistent-but-
wrong assumption bug that's bitten this session before (the ONVIF `Transformation` formula, way
earlier the same day): 3 of 4 cases still showed `#video-panel` with its own internal scroll active.
Root cause of *that*: `flex-shrink` compresses the flex item's own box, but does nothing to the
*content* inside it — the aspect-ratio'd video doesn't get shorter just because its container did, so
a shrunk `#video-panel` just showed the exact same video, now clipped/scrolling internally. Fixed by
switching to `flex-shrink: 0` (never shrink at all) — `#video-panel` is now unconditionally exactly the
video's own rendered size, full stop, which is what actually eliminates the internal scrollbar rather
than just resizing the box around a video that stays whatever size it always was.

**`flex-shrink: 0` alone reopened a different failure mode**: if `#video-panel` refuses to shrink and
the video's own height genuinely exceeds the viewport (a narrow window with a tall/portrait-oriented
video), the excess has to go *somewhere* — `html`/`body`'s shared `overflow: hidden` (`css/window.css`,
still correct for row mode's own stated reasoning) would otherwise clip it invisibly, with the rest of
the page unreachable. Fixed with `#container.split-portrait { overflow-y: auto; }` — `#container`
itself becomes the scrolling region for this one case, verified with a deliberately extreme 9:32
aspect ratio at 800×900: confirmed via `getComputedStyle` that `#container`'s own box height stayed
correctly clamped to the 900px viewport (did **not** grow to fit content, which is what a first,
mis-targeted test run at 300×400 appeared to show — that viewport's *width* was under `css/window.css`'s
own pre-existing, completely unrelated `768px` mobile breakpoint, which sets its own `html,body{height:
auto; overflow:auto}` and made the real column-mode CSS impossible to isolate; re-run at 800×900,
which avoids the mobile breakpoint while still being portrait, gave a clean, correct signal), while
`scrollHeight` correctly exceeded `clientHeight` and the video stayed reachable (non-zero rendered
height, confirmed after simulating a scroll) rather than clipped.

**`#drag` hidden in column mode, `state.columnSplitRatio` removed entirely.** Once `#video-panel` has
no adjustable ratio in column mode, a drag handle that no longer resizes anything would just be
confusing UI, not a feature worth preserving inertly — same precedent `css/window.css`'s own `<=768px`
breakpoint already set for hiding `#drag` once its split doesn't exist there either. The now-entirely-
unused `columnSplitRatio` state field and the drag handler's column-axis math were deleted rather than
left as dead code, per the project's own "don't add complexity beyond what's needed" convention — the
`mousemove` handler kept one small added guard (`state.splitOrientation !== 'row'` → return) for the
edge case of the window flipping to column mode while a row-mode drag is still physically in progress.

**Verified**: `npx tsc` clean. Live Playwright checks across the real device's 4:3 ratio, 16:9, and
several viewport width/height combinations all showed `gap: 0` (computed as
`#control-panel.getBoundingClientRect().top - #video-panel.getBoundingClientRect().bottom`, not just
"looks close" from a screenshot) and `#video-panel.scrollHeight === #video-panel.clientHeight` (no
internal scrollbar) in every case; row mode (drag, centered positioning, ratio memory) re-confirmed
unaffected by any of these column-mode-scoped changes.

**How to apply**: a JS-set percentage-of-container size and a CSS-`aspect-ratio`-driven content size
are two independent sources of truth for the same box's dimension — whenever both exist on the same
axis of the same element, they will eventually disagree, and the disagreement shows up as exactly this
class of bug (a gap when the reservation is generous, an overflow when it's stingy). The fix is never
"pick better default numbers" — it's recognizing that only one of the two should own that axis at all;
here, the video's own aspect ratio is the one authoritative source once a ratio-driven axis and a
content-driven axis end up stacked directly against each other with no room for both to be "right"
simultaneously. And as with the earlier `Transformation`-formula bug this session, a first fix that
merely *seems* to solve the reported symptom (content-sizing seemed obviously sufficient) still needs
live verification against the same numbers/cases that exposed the bug in the first place — the
gap disappeared immediately, but the double-scrollbar half of the same report was still there until
that verification pass actually caught it.

## Added FR-6.12 (`#audio_encoder_mode`) pointed at an unpublished `@melchi45/rtsp-over-websocket` feature — `package.json` temporarily pinned to a local `file:` dependency

Direct follow-up to a same-day session in the `rtsp-over-websocket` sibling repo (its own `MEMORY.md`
has the full player-side story): that repo added a `RTSPOverWebSocket.ts` `audioEncoderMode`
property/`audioencodermode` attribute (`'auto'`/`'wasm'`/`'webcodecs'`, selects the G.711/G.726-to-AAC
transcoding implementation) to let the user A/B test whether its existing WASM transcoder is a real
contributor to a reported `DEMUXER_UNDERFLOW`/playback-stutter symptom. This repo's `window.html`
consumes that package via `@melchi45/rtsp-over-websocket` from GitHub Packages (`^1.1.14` at the
time), which predates the new property — the feature genuinely didn't exist in anything installable
from the registry yet.

**Fix applied**: the user manually changed `package.json`'s dependency to
`"@melchi45/rtsp-over-websocket": "file:../rtsp-over-websocket"` (the two repos are sibling
directories under the same parent), then `npm install` was re-run, which replaced
`node_modules/@melchi45/rtsp-over-websocket` with a symlink to the sibling checkout (`file:` deps to
a local relative path get symlinked, not copied, under a normal `npm install`). This only actually
works once that sibling repo's own `npm run build:player` has been run — a `file:` link exposes
whatever `dist/` that repo currently has on disk, not source; `package-lock.json` still shows the old
registry-resolved `1.1.14` entry (not yet regenerated), which is expected and harmless for local dev
but **must not ship this way** — `package-lock.json` needs regenerating (and the real published
version restored) once `@melchi45/rtsp-over-websocket` actually publishes a release containing
`audioEncoderMode`.

**How to apply**: when a request depends on a sibling/vendored package's very-recently-added,
not-yet-published feature, check the installed version's actual capability (`grep` the built
`node_modules/.../dist/` output, don't assume the source repo and the installed copy are in sync)
before writing consumer code against it — here confirmed via `grep -c audioEncoderMode
node_modules/@melchi45/rtsp-over-websocket/dist/player/rtsp-over-websocket.esm.js` returning `0`
before the `file:` switch. A `file:` relative-path dependency plus a rebuild of the sibling repo is
the fastest way to develop against an unpublished sibling-repo feature without a real publish/version
bump — but it's a temporary development state, not something to leave in place across a commit meant
to ship.

---

## The ~9GB "VideoTagPlayer leak" was the page's own log panels: `el.value = el.value + data` with no cap, fed one ONVIF XML frame per video frame

Reported directly by the user as "VideoTagPlayer.ts 를 사용한 장기 재생 동작중에 브라우저 작업관리자에서
… 9GB", i.e. attributed to the player library — reasonable, since the `rtsp-over-websocket` sibling repo
had just spent a full day fixing real leaks there (its `MEMORY.md` has that story). But by then every
queue in that player was already capped and MSE bounds its own `SourceBuffer`, and a V8 heap leak
would have OOM-crashed the tab long before 9GB. Nine gigabytes of *renderer* memory that grows with
elapsed time, on a page whose player side is bounded, points at native/DOM-side text, not JS objects.

**The mechanism.** `helpers.ts`'s `changedebug()`/`changertsp()`/`changeonvif()` and
`videoControl.ts`'s `onError()` all appended by `el.value = el.value + data + '\r\n'`. Nothing ever
trimmed: `<textarea maxlength="5000">` limits *typed* input only, and the `input` listener that
truncated to `maxLength` fires only on user edits — programmatic `.value` assignment bypasses both.
Every append also re-copies the entire string, so the main thread degrades as the value grows
(consistent with the earlier "playback stutters once memory passes ~1GB" reports). The dominant feed
is `#onvif_info`: the player's `meta` event fires once per ONVIF metadata frame — one per *video*
frame on a Wisenet camera with analytics on — and `onmeta()` appends the whole XML, `beautifyXml()`-
expanded, with `#use_onvif` checked by default. Kilobytes per frame × frames per second × hours.

**Why it surfaced when it did.** The append pattern is as old as the page (`src/shared/` has it too),
but `meta` events only started flowing on 2026-09-04: `@melchi45/rtsp-over-websocket`'s
`onRTSPOverWebSocketMeta()` used to require *both* `.json` and `.xml` before dispatching, and this page
never populates `.json`, so every frame was silently dropped until that `&&` became `||` (b546545) —
the same day the ONVIF Information panel (v1.60/v1.61) was added. The user's leak reports started right
after. A dormant unbounded append became live the moment its feed was switched on.

**The fix** (`src/shared-v2/` only): one `appendLogPanelLine(el, data)` in `helpers.ts`, used by all
four append sites, capped at `LOG_PANEL_MAX_CHARS` (100,000 chars) and trimmed from the front at a
line boundary so the oldest visible line is whole. `maxlength`/`input` listeners left alone (typed-
input behavior stays legacy-identical). SRS FR-12.7, DESIGN v1.68 deviation, TC-54 (new page only).

**How to apply**: when a leak is reported "in component X", first ask whether X can even *hold* that
much — a bounded component can't produce an unbounded curve, and a JS-heap leak can't reach 9GB
without an OOM. Then look at what X *emits* and who accumulates it: per-frame events (`timestamp`,
`meta`, `statistics`) are the highest-rate feeds on the page, and any textarea/DOM/array they land in
without a cap is the leak, regardless of which component's name is on the bug. Also: `maxlength` is
not a cap on `.value`.

---

## `.field` only wrapped its own children below the 768px viewport breakpoint, not when `#right_panel` was narrowed via `#drag`

Reported directly by the user with a screenshot: `#live_control`'s buttons plus the dynamically-
created `#timestamp_date`/`#timestamp_time` pair (playback.ts's `updateTimestampReadout()`) stayed
in a fixed layout and overlapped neighboring controls when `#right_panel` was resized narrower via
the `#drag` handle — even though the browser window itself was well above 768px wide.

**Root cause.** `css/window.css`'s `.field-row` (line ~430) always had `flex-wrap: wrap`, but
`.field` itself (line ~437) only got `flex-wrap: wrap` inside the `@media (max-width: 768px)` block
— added earlier specifically so a wide `.field` (like `#live_control`'s button group) wouldn't
overflow a phone-width *viewport* (see that block's own removed comment). That fix implicitly
assumed a `.field` could only run out of room when the *viewport* narrowed. It can't: `#right_panel`
is absolutely positioned with a `width` the user drags directly (`#drag`, see architecture.md), so
its available width is independent of the viewport — dragging it narrower overflowed `.field`
exactly the same way a phone-width viewport used to, just without a media query to catch it.

**The fix**: moved `flex-wrap: wrap` onto the base `.field` rule (unconditional — harmless when
there's room, since it only visibly wraps once content doesn't fit) and removed the now-redundant
mobile-only override. One CSS file, so it applies to both `dist/` outputs and to `src/shared-v2/`
too (`css/window.css` lives under `src/shared/` and isn't one of the files `build:shared-v2`
overwrites). See docs/architecture.md's "Responsive layout" section.

**How to apply**: when a "doesn't reflow"/"overlaps" layout bug is scoped to "narrow viewport" in
existing CSS, check whether the *container* the affected element sits in can also be resized by
something other than the viewport (a drag handle, a split pane, a sidebar toggle) before assuming a
`@media` viewport query is the right tool — a container-relative overflow needs a container-
relative fix (unconditional flex-wrap here; a CSS container query would be the more targeted tool
if the wrap needed to differ by breakpoint rather than just "wrap once it doesn't fit").

## Column-mode scroll confined below the video — `#control-panel`'s own shrink/scroll silently absorbed all the overflow

Reported directly by the user with two screenshots: on a narrow, tall window (column/portrait split
mode), a tall `#control-panel` only showed a scrollbar for the strip below the video — the video
itself stayed pinned at the top, unreachable-by-scroll along with the rest of the page.

**Root cause.** `#container.split-portrait` has had `overflow-y: auto` since v1.65 specifically as a
"scroll the whole stack" fallback (see `docs/window-ui/DESIGN.md`'s FR-2.6 section) — but it never
actually engaged. `#control-panel`'s base rule (`flex: 1 1 auto; min-height: 0`, plus its own
`overflow-y: auto`) is unconditional, including in column mode. Since `#video-panel` is already
non-shrinking (`flex: 0 0 auto`, v1.65, for its own aspect-ratio reasons), `#control-panel` was the
*only* flex child left that could shrink — so the flex algorithm satisfied the column's total height
against `#container`'s box entirely by compressing `#control-panel` down to whatever room was left
below the video and scrolling *inside* it. `#container`'s own overflow only ever sees a box whose
children already fit perfectly (that's what shrinking accomplishes), so it never has anything to
scroll. The v1.65 design doc explicitly (and wrongly) called this "two independent scrollable
regions at different levels, not a conflict" — it hadn't accounted for one region always absorbing
100% of the overflow before the other ever saw any.

**The fix**: `#container.split-portrait #control-panel` now also gets `flex: 0 0 auto; overflow:
visible` — matching `#video-panel`'s own column-mode treatment. Neither child can shrink anymore, so
the column's real total height shows up at `#container`'s level (or, at narrow viewports where a
pre-existing unrelated `<=768px` media query hands `html`/`body` an `auto` height instead, at the
page level) exactly when it doesn't fit, and one scrollbar covers video + controls together. Row
mode's `#control-panel` (`flex: 1 1 auto`, its own internal scroll) is untouched — correct there, a
short video next to a tall control column should let the column scroll on its own.

**How to apply**: when a flex column has one non-shrinking sibling (sized by an aspect ratio, an
image, anything with `flex-shrink: 0`) and you want the *container's* overflow to be the thing that
engages when content doesn't fit, every *other* sibling needs `flex-shrink: 0` too (or equivalently
`overflow: visible` instead of its own `auto`) — a single shrinkable+scrollable sibling will always
volunteer to absorb 100% of the overflow itself before a container-level `overflow: auto` ever gets
a chance to see any of it. "The container has `overflow: auto`" is not sufficient evidence that it
will ever actually scroll; check whether anything inside it can shrink first.

## `#talk` restyled + finally wired to `talk()` — `isplay` is a getter-only accessor, and disabled-button color needs explicit CSS unlike hidden radio/checkbox inputs

Landed in `src/shared/window.ts` first, then `src/shared-v2/audio.ts` right after (same session, both
now wire `#talk`/`#unmute`/`#mute` identically — see `docs/window-ui/SRS.md` FR-8.6 v2.52/DESIGN.md
v1.74 for the `src/shared-v2/` side's own detail). Requested directly by the user: restyle `#talk`
("Talk") and `#unmute`/`#mute` ("Audio Control") to
match the existing `#sunapi_toggle` (Off\|On) / `#play_type_toggle` (Live\|Playback) segmented-pill
look, via `mountSwitch()` — `#talk` as a checkbox target (`#talk_toggle`), `#unmute`/`#mute` as a
button-group target (`#mute_toggle`, `data-value="unmuted"`/`"muted"` added to the existing buttons).
Both are non-destructive per `mountSwitch()`'s own design — the real `<input id="talk">`/
`<button id="unmute">`/`<button id="mute">` stay exactly where they were, same ids, same existing
click/change listeners untouched.

**Real bug found while wiring this**: `#talk` had never actually been connected to anything in
`window.ts` — only its `.disabled` state was ever toggled (four call sites, tied to play/mute state),
never its value. Checking or unchecking it visibly changed nothing. Root cause was simply that no
`change` listener was ever added for it (unlike `use_gmt`/`timezone`/every other real input in this
file). `@melchi45/rtsp-over-websocket`'s player object has a `talk(flag: boolean): void` **method**
(not a gettable/settable property the way `GMT`/`startTime` are) that sends an `'audioOut'` control
command — new `changetalk()` calls it, gated on `isplay` the same way the pre-existing `mute()`/
`unmute()` already are.

**Verifying this without a real device — `isplay` has no public setter.** A first attempt at a
Playwright smoke test tried `player.isplay = true` to simulate an active stream (so `changetalk()`'s
guard wouldn't block the call) — this silently no-op'd with zero error, and `changetalk()`'s own
`talk()` call never fired. `isplay` turned out to be a getter-only accessor on the player class;
assigning to a getter-only property is a silent no-op in non-strict code (Playwright's `page.evaluate`
callback isn't a module, so it isn't automatically strict-mode) rather than a thrown `TypeError` —
easy to miss since nothing errors and the assignment *looks* like it should have worked. Fixed the
test with `Object.defineProperty(player, 'isplay', { value: true, configurable: true })`, which
overrides the accessor outright; confirmed `changetalk()` then correctly calls `talk(true)`/
`talk(false)` on toggle. Worth remembering for any future test/debug script against this player
class: prefer `Object.defineProperty` over a plain assignment for any of its several getter-only
properties, and don't trust a silently-succeeding assignment as proof a property is actually
writable.

**CSS gap found while adding the two new switches**: `docs/switch-component/`'s FR-12 (disabled
styling) only ever covered the radio-group target (`#sunapi_toggle`'s own On/Off is a checkbox, but
the *disabled* HTTP/HTTPS toggle that FR-12 was originally written for is a radio-group) — the
checkbox and button-group targets had no disabled CSS at all. For a checkbox target this is a real
visual gap (the checkbox itself is `display: none` in segmented mode, so a native `:disabled` state
has no visual path without CSS naming it explicitly — `#talk_toggle` would otherwise look identically
clickable whether actually disabled or not). For the button-group target it's more subtle: a
`<button>` *is* the visible element (no hidden-input-plus-label indirection), so it does get some
native browser dimming when `disabled` — but not enough to visibly counteract this component's own
custom `background`/`color`, which still showed through mostly unchanged without an explicit
`:disabled` rule. Added both (`docs/switch-component/DESIGN.md` v1.1) — same `--button-disable-color`/
`--button-disable-font-color` look as the existing radio rule, graying only the option that does
*not* reflect the current state.

## Mute/Unmute (`audioIn`) never touches RTSP; Talk (`audioOut`) fully reconnects — `open(null, audioOutStatus)` does close()+startStreaming()

Reported directly by the user with a real device RTSP log (TEARDOWN of the old `Session`, then a
brand-new `OPTIONS`(`CSeq: 1`)/`DESCRIBE`/`SETUP`×3/`PLAY` with a new `Session` id) after clicking
Mute/Unmute — asked to confirm against `@melchi45/rtsp-over-websocket` source whether that library
reconnects RTSP for a plain mute/unmute.

**It doesn't.** `RTSPOverWebSocket.ts`'s `mute()`/`unmute()` set `cmd: 'audioIn'` and call
`player.control(info)` → `StreamPlayer.ts`'s `controlAudioIn()` → `MediaRouter.ts`'s
`sendCommandData('audioIn', ...)` → `controlAudioPlayer()`, which only flips a local `mute` flag and,
for `type === 'canvas'` players, creates/destroys the local `AudioPlayerAAC`/`AudioPlayerGxx` decoder
instance (`createAudioPlayer()`/`deleteAudioPlayer()`) — no `RtspClient`/network call anywhere in this
chain. The incoming audio RTP track (`trackID=a`, `a=recvonly`) is already part of the very first
`SETUP` regardless of mute state, so muting is purely a local playback toggle.

**`talk()` (`cmd: 'audioOut'`) is the one that reconnects.** `controlAudioOut()` calls
`this.open(null, audioOutStatus)`; `open()`'s `info === null` branch (`StreamPlayer.ts` ~L433-440)
unconditionally does `this.close(null, callback)`, and once the RTSP state reaches
`'Teardown'`/`'Options'`, the callback fires `this.startStreaming()` — a full new session from
scratch. This exactly matches the pasted log's shape (new `Session` id, `CSeq` reset to 1). The
likely reason: the initial `SETUP`/SDP only ever negotiates the audio track as `recvonly` — turning on
2-way Talk needs the session renegotiated with a send-capable track, so the library just tears down
and reopens rather than trying to add a track mid-session.

**Practical upshot for this codebase**: `src/shared-v2/`'s `#talk`'s `disabled` state must never be
coupled to mute/unmute status (a real bug found and fixed here, `docs/window-ui/SRS.md` FR-8.6
v2.53) — they're unrelated operations with very different network cost. Talk's own reconnect when
turned on during Live playback is expected/correct; a reconnect from Mute/Unmute would not be.

**Playwright gotcha found while verifying the v2.53 fix**: a first check (`page.goto(...,
{waitUntil: 'load'})` then an immediate `page.evaluate()`) showed the Mute/Unmute switch still
defaulting to "Unmute" active even after adding `muteSwitch.setValue('muted')` right after mounting
in `setupAudio()`. Not a bug in the fix — `'load'` only waits for the initial HTML/resources; the
module script that actually calls `setupAudio()` hadn't run yet by the time `evaluate()` read the
DOM. Switching to `waitUntil: 'networkidle'` (plus a short extra wait) showed the correct "Mute"
active state. Worth remembering generally for this app: don't trust a `page.evaluate()` read
immediately after `waitUntil: 'load'` as proof that page-init JS (as opposed to just HTML) hasn't
run yet — `waitForSelector` on a static element doesn't prove it either, since the element exists in
markup before any script executes.

## `#talk_toggle`'s mic icon: "icon on a 2-option pill" isn't the same as "one icon that changes color" — new `'icon-toggle'` switch variant

Requested directly by the user, `src/shared-v2/` only: replace `#talk_toggle`'s "Off"/"On" text with
a microphone icon. First attempt stayed inside the existing `mountSwitch()` `'segmented'` variant and
added an `icon: 'mic'` option (new `SwitchOptionConfig.icon` field, `docs/switch-component/SRS.md`
FR-13) to *both* options — technically what was asked ("mic icon instead of text"), but visually
wrong: a segmented switch always renders **both** options' content side by side, so this produced two
mic glyphs next to each other, reading as "two microphones." The user corrected it live: they wanted
**one** icon whose *color* changes (gray Off, blue On), not two icons where the pill background
happens to move. That's a structurally different DOM shape — a segmented/slider/button-group switch
is fundamentally "N options' content, one of which is highlighted"; what was actually wanted is "one
element, recolored by state" — no existing variant did that, so it became a new one, `'icon-toggle'`
(FR-14): `mountCheckbox()` gained a third branch that creates exactly one `<label>` (from
`options[1]`, the checked-state option), and a plain `:checked ~` CSS rule recolors it, no JS-side
re-rendering needed on toggle. Also added a circular hover background, since a lone icon (unlike two
labeled pill segments) gives no other visual hint that it's clickable.

**How to apply**: "render X instead of the label" and "the whole control should look like X" are not
the same request — the former can usually reuse however many DOM elements the current variant already
produces, the latter may need a genuinely different element count/structure. When a visual request
names a *count* ("one icon," "a single X") as well as content, that count is often the harder
constraint to satisfy and worth checking against the target component's existing structural
assumptions before implementing, not just swapping the content itself.

## `npm run build:shared-v2` alone does NOT refresh `css/switch.css` (or `window.css`/`table.css`/`disclosure.css`/`modal.css`) in the shipped `dist/`

CLAUDE.md already documents which files `build:shared-v2`'s overwrite step touches in
`dist/chrome-extension/`/`dist/nodejs/examples/public/`: `window.html`/`window.js`/`window.js.map`/
`scripts/socket.js`/`css/calendar.css`/`css/event-timeline.css`/`css/split-layout.css`. `css/
switch.css` (along with `window.css`/`table.css`/`disclosure.css`/`modal.css`) is **not** in that
list — it's copied into `dist/` only by the full assemble step (`npm run build:no-shared-v2`, i.e.
`node scripts/build.js` with no/other target), since it's a shared static asset reused byte-for-byte
by both `src/shared/` and `src/shared-v2/`, not something `buildSharedV2()` owns.

Confirmed to also apply to `src/shared/scripts/legacy-globals-bridge.js` (2026-09-15, FR-8.8's
`window.XmlParser` addition): it's copied verbatim (not compiled) by the full assemble step, same as
the CSS files above, and `build:shared-v2` alone does not touch it either. Right sequence after
editing it: `npm run build:no-shared-v2` (copies the updated bridge file, but also temporarily
overwrites `window.js` with the *legacy* `src/shared/` build) then `npm run build:shared-v2` (puts
the `src/shared-v2/` build back on top) — same two-step order as `@melchi45/rtsp-over-websocket`
vendored-bundle changes and the CSS files, for the same underlying reason.

Hit for real during the SIP call feature (FR-8.7): edited `src/component/switch/switch.css`'s new
`.ws-icon-btn-*` icon rules (a follow-up color fix, Called/Disconnect icons), then only ran `npm run
build:shared-v2` to verify — the change showed up correctly in `dist/shared-v2-preview/` (which
`build:shared-v2` *does* fully rebuild from scratch every time) but **not** in
`dist/chrome-extension/`/`dist/nodejs/examples/public/`, since those still had the `css/switch.css`
copy from the last `build:no-shared-v2` run, which predated the CSS edit. The user reported "아이콘은
변경이 안되었습니다" (the icon hasn't changed) against the real running app — a live repro of exactly
this gap, not a caching/browser issue on their end.

**How to apply**: this is the same two-step ordering already known for `@melchi45/rtsp-over-websocket`
vendored-bundle changes (`build:no-shared-v2` then `build:shared-v2`, in that order) — but it applies
even for a `src/shared-v2/`-only change, if that change touches one of these five shared CSS files
specifically (not `.ts`/`.html` files, which `build:shared-v2` does own). When in doubt, run both
steps in order rather than assuming `build:shared-v2` alone is enough just because the change was
`src/shared-v2/`-scoped in source.

## SIP call support (FR-8.7) silently never activated on the native-TLS-proxy path

Reported directly by the user against a real SIP-capable device (self-signed cert, "Bypass
Untrusted Certificate (Native Host)" checked): "`/stw-cgi/network.cgi?msubmenu=sipcall&action=check`
처리가 안되고 있습니다" — the endpoint never seemed to be hit. Root cause traced into
`@melchi45/rtsp-over-websocket`'s `SunapiManager`: `detectSipSupport()` (private) was only ever
called from `init()`'s own internal `attributes.cgi` success handler, but `init()` is never called
at all on this repo's native-TLS-proxy branch (`device.ts`'s `initSunapiManager()` — see
FR-4.8/`docs/native-https-proxy/`) — `NativeSunapiClient.initDevice()` (`src/shared/scripts/
nativeSunapiClient.ts`) replicates `init()`'s device-normalization and first `attributes.cgi` GET by
hand instead, precisely because `init()` unconditionally builds its own internal XHR-based
`SunapiClient` and can't be redirected through the native-messaging proxy. That file's own doc
comment already flagged the duplication; it just didn't (couldn't, since the method was private)
also replicate the SIP-detection call. Result: `_supportSIP` stayed permanently `false` on this
path, `startSipCallPolling()` never started, and `action=check` was never sent — with zero error
output anywhere, since nothing ever attempted the request. Live-confirmed via the console log: the
real device's `attributes.cgi` XML correctly reported `Network/Support/SIP` as `True`, but the
logged SUNAPI request sequence went `attributes.cgi` → `getclientip`/`deviceinfo`/`videosource`/…
with no `sipcall` request ever appearing.

A first fix attempt (also landed, and worth keeping on its own merits) changed
`startSipCallPolling()`'s poll-failure `.catch()` from the gated `this.debugLog.debug(...)` — silent
unless a consumer opts into `debug: { network: true, level: 'debug' }`, which nothing in this repo
does — to an unconditional `console.error('[SunapiManager] sipcall status poll failed', error)`,
matching that codebase's own convention (`AttributeService.ts`'s raw `console.error` calls) of
always surfacing real request failures regardless of debug config. This did **not** fix the actual
report: re-testing produced no console error either, which was the tell that the poll was never
starting in the first place, not failing silently.

Actual fix: made `SunapiManager.detectSipSupport()` public (`@melchi45/rtsp-over-websocket`, see
that repo's own `docs/player/02-network.md`/`MEMORY.md`) and added an explicit
`state.getSunapiManager().detectSipSupport(attributes)` call in `initSunapiManager()`
(`src/shared-v2/modules/device.ts`), right before the existing `applySipSupport(...)` read —
using the exact same already-resolved `attributes` value on both branches. Harmless idempotent
re-run of what `init()` already did internally on the plain (non-proxy) path; the only way
`detectSipSupport()` ever runs at all on the native-proxy path.

**How to apply**: any future SUNAPI capability/state that only gets derived inside `SunapiManager
.init()`'s own `attributes.cgi` handler needs a second thought for the native-TLS-proxy consumer,
which bypasses `init()` entirely via `attach()` + `NativeSunapiClient.initDevice()` — either the
derivation method needs to be public so `device.ts` can re-run it explicitly (this fix's shape), or
`nativeSunapiClient.ts`'s own duplication of `init()`'s logic needs to grow to cover it too. And
more generally: when a report says a SUNAPI feature "just doesn't seem to work" with literally no
error anywhere (not even after wiring up proper `console.error`), suspect the request is never being
sent at all rather than failing silently — check whether the code path that would trigger it
actually runs on whichever connection method (`init()` vs. native-proxy `attach()`) the user is
really using; this repo's two connection paths have diverged in non-obvious ways before.

## Temperature context-menu group (FR-8.8) — this repo's whole job is one capability flag

Added 2026-09-15, requested directly by the user: a "Temperature" context-menu group in the player
(`<rtsp-over-websocket>`) showing red/blue Min/Max box-temperature dots from ONVIF Radiometry
events. The entire feature — parsing, overlay rendering, the context-menu group/toggle — lives in
`@melchi45/rtsp-over-websocket` (see that repo's own `docs/player/10-onvif-metadata-overlay.md`
REQ-PLY-119/120 and `MEMORY.md`); this repo's *only* responsibility is reading `attributes.cgi`'s
per-channel `Eventsource/Support/BoxTemperatureDetection` flag for the connected channel and setting
it onto the player's new `temperatureDetection` property (`device.ts`'s `initSunapiManager()`,
mirroring the pre-existing `player.android = ...IsAndroid` line).

Finding the exact XML path was the actual blocker, not the code: the user's initial spec only
quoted the bare `<attribute name="BoxTemperatureDetection".../>` alongside a `<channel number="0">`
wrapper, with no enclosing `<group>`/`<category>` — insufficient to write a correct
`XmlParser.parseAttributeSectionByChannel()` call (guessing wrong here would have silently just
never shown the Temperature group, the same class of bug FR-8.7's SIP JSON-candidate-key guess
already risks). Confirmed live via a real TNM-C2712TDR thermal camera's full `attributes.cgi`
response (the user pasted it after fetching it themselves in a plain browser tab): it's
`<group name="Eventsource"><category name="Support"><channel number="N"><attribute
name="BoxTemperatureDetection" type="bool" .../>` — sibling to plenty of other per-channel
Eventsource/Support flags (`FaceDetection`, `TamperingDetection`, `EarlyFireDetection`, etc.), a
group name with no obvious reason to guess correctly ahead of time (not `Recording`, not
`VideoAnalytics`, not a dedicated `Radiometry`/`Thermal` group).

**This session could not fetch attributes.cgi from the real device itself, even when handed the
camera's IP and admin credentials directly** — a real limitation worth remembering: this
environment (a cloud/sandboxed agent session, not a plain WSL bash on the user's own PC) has *zero*
network path to the user's LAN, confirmed by a raw `curl --digest`, a bare `/dev/tcp` connect, and
even `ping` all timing out identically against the camera's IP. This is a different, more total
constraint than `CLAUDE.md`'s existing "WSL2 can't reach real UDP-broadcast devices" note (which is
about broadcast specifically, on the user's own WSL2, which *can* still reach a unicast IP) — worth
distinguishing if this comes up again: a normal interactive WSL session on the user's machine might
still be able to reach a LAN device directly, this kind of session cannot, period.

**How to apply**: (1) when a spec names an `attributes.cgi` attribute without its full
group/category path, ask for either the full XML context or a pointer to where the user can look it
up (their own browser hitting the device URL directly, or the app's own Debug Information panel,
which already logs the full `attributes.cgi` payload via `changedebug('onattributes: ...')`) — don't
guess a plausible-sounding group name for a per-channel capability flag; (2) if a task seems to call
for fetching something from the user's own network/device directly, don't assume it's possible just
because credentials are offered — verify connectivity first (a cheap `curl`/`/dev/tcp` probe) before
promising to check it "directly," and say so plainly if it fails, rather than retrying blindly.

**Follow-up, 2026-09-15 (entirely inside `@melchi45/rtsp-over-websocket`, no change on this repo's
side):** the user reported live that a device with multiple Radiometry detection areas only ever
showed one area's Min/Max dots at a time — each `ItemID` arrives in its own separate metadata
message, and the player's original cache/renderer assumed exactly one reading existed. Fixed by
accumulating readings per `ItemID` instead of replacing a single cached value, plus an `AreaName`
(falling back to `ItemID`) label per area. See that repo's own `docs/player/10-onvif-metadata-overlay.md`
and `MEMORY.md` for the full writeup — `device.ts`'s `player.temperatureDetection` wiring above is
unaffected, this was purely a rendering/accumulation bug in the vendored player.

**Build gotcha found while shipping that follow-up**: `external-lib/rtsp-over-websocket/
rtsp-over-websocket.esm.js` (the vendored player bundle) turns out to belong to the exact same
"`build:shared-v2` alone does NOT refresh this" category as `css/switch.css` et al. (see that
dedicated MEMORY.md entry above) — `scripts/build.js`'s `buildSharedV2()` overwrite loop only
touches `window.html`/`window.js`/`window.js.map`/`scripts/socket.js`/`css/calendar.css`/
`css/event-timeline.css`/`css/split-layout.css`; `external-lib/` is copied only by the full assemble
(`copySharedWebAssets()`, called from `build:no-shared-v2`/`npm run build`), on the (previously
correct, now stale) assumption in that function's own comment that it's "identical between
src/shared/ and src/shared-v2/ already... so nothing needs re-copying there" — true for the file's
*origin* (both trees load the same vendored bundle) but not for how often its *content* changes: a
`@melchi45/rtsp-over-websocket` source edit + `npm run build:player` regenerates it on every
iteration, unlike the genuinely-static assets that comment was written for.

Hit for real while iterating on the multi-area/dot-size Temperature fixes: after the very first
round (multi-area accumulation) a `build:no-shared-v2` had incidentally already run for an unrelated
reason (the `legacy-globals-bridge.js` `XmlParser` change earlier the same session), so
`build:player` + `build:shared-v2` alone *appeared* to be sufficient and got verified as such — a
false confirmation, since the full assemble from that unrelated change was doing the actual work.
The very next round (dot/label size + per-dot labels) had no such incidental full build, so
`build:player` + `build:shared-v2` silently shipped **zero** of the new player code to
`dist/chrome-extension/`/`dist/nodejs/examples/public/` — caught only by explicitly `grep`-checking
the shipped `external-lib/` file for new symbol names after the "successful" build, not by any error
or warning.

**How to apply**: any change to `@melchi45/rtsp-over-websocket`'s source needs, in order: (1)
`npm run build:player` in that repo, (2) `npm run build:no-shared-v2` in this repo (refreshes
`external-lib/` from the now-updated `node_modules/@melchi45/rtsp-over-websocket` symlink — plus, as
a side effect, temporarily puts the *legacy* `src/shared/` build in `window.js`), (3) `npm run
build:shared-v2` again (restores the `src/shared-v2/` build on top). Verify by `grep`ing the shipped
`dist/chrome-extension/external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js` for a symbol
unique to the change — don't trust "the build command exited 0" alone, since this exact gap produces
no error, just silently stale output.

## Temperature Difference (FR-8.9) — same "this repo just feeds capability + one fetch" shape as FR-8.8

Added 2026-09-15, requested directly by the user right after Temperature/Coordinate (FR-8.8): a
"Difference" row in the same context-menu group, showing a persistent banner per currently-active
Temperature Difference rule. Same architecture as Coordinate — the actual UI lives entirely in
`@melchi45/rtsp-over-websocket` (`docs/player/10-onvif-metadata-overlay.md` REQ-PLY-122/123 there);
`device.ts` only detects the capability (`attributes.cgi`'s `Eventsource/Support/TemperatureDifference`
— confirmed the *same* group/category as `BoxTemperatureDetection`, so
`detectTemperatureDetectionSupport()`'s XML/JSON dual-shape logic was refactored into a shared
`detectEventsourceSupportFlag(attributes, attributeName, channelIndex)` rather than duplicated) and,
new for this feature, also fetches a one-shot rule catalog (`SunapiManager
.getTemperatureDifferenceRules(channelIndex)`) since a live Temperature Difference event carries no
`ThresholdTemperature` of its own — only `RuleName`+`State`.

**Endpoint confusion, worth remembering**: asked the user for `eventsources.cgi?
msubmenu=temperaturedifference`'s actual response (same reasoning as `BoxTemperatureDetection`'s own
group/category ambiguity earlier — don't guess a per-channel REST shape). The user's first reply
pasted `msubmenu=boxtemperaturedetection`/`boxtemperaturedetectionoptions` instead — genuinely
similar-looking data (`AreaName`/`ThresholdTemperature` per ROI) that looked like it might cover the
new feature too, and the user explicitly asked whether it could be reused by matching ROI/rule
identifiers. It could not: the live ONVIF event's `RuleName` ("test2") is a free-form name from a
different identifier space than ROI `AreaName` ("A"/"B") — confirmed only once the user fetched the
actual `temperaturedifference` endpoint and it returned its own independent `Rule` list unrelated to
ROI names, and confirmed further by `attributes.cgi`'s own independent `MaxBoxTemperatureDetectionArea`/
`MaxTemperatureDifferenceRule` limits (two separate rule systems, not one feature with two views).

**Also confirmed this session**: `eventsources.cgi`'s `Channel=` query param is 0-based, the same
index `BoxTemperatureDetection` already uses (not the 1-based UI channel number) — asked explicitly
rather than assumed, since guessing wrong here would have silently returned an empty/wrong-channel
rule list with no error.

**Multi-session note**: this feature was implemented in this session while a *separate*, concurrent
session was simultaneously building "Early Fire Detection" (a related but distinct
`Eventsource/Support`-gated capability) in the very same shared files (`device.ts`,
`RTSPOverWebSocket.ts`, `SunapiManager.ts`, `OnvifOverlay.ts` in the companion repo). Both sessions'
changes landed compatibly in the end (the Early Fire Detection session's own code reuses this
session's `detectEventsourceSupportFlag()` refactor correctly), but a build attempt mid-way hit a
real, if transient, `tsc` error (`applyOnvifEventMenuStructure` referenced before the other session
had finished defining it) — resolved by simply waiting ~90s and retrying, not by touching the other
session's in-progress code. See `@melchi45/rtsp-over-websocket`'s own `MEMORY.md` for the endpoint
confusion writeup from that repo's side.

**How to apply**: (1) when two similarly-named SUNAPI features/endpoints exist, don't assume one's
already-known response shape covers the other just because field names overlap
(`ThresholdTemperature`, `AreaName`-vs-`RuleName`) — confirm the actual endpoint's real response
first. (2) If a build fails on a symbol that looks like it should obviously exist (e.g. a method
referenced but not yet defined) and nothing in *this* session's own diff explains it, check whether
another concurrent session is mid-edit on the same shared file before trying to "fix" it yourself —
briefly waiting and retrying is usually correct; guessing at someone else's in-progress design is not.

## Early Fire Detection (FR-8.10) — same capability-flag shape as FR-8.8/8.9, but network work is toggle-gated, not eager

Added 2026-09-15, requested directly by the user (the spec named `SunapiManager.ts` as the starting
point). Same `detectEventsourceSupportFlag()` reuse as FR-8.9 — `Eventsource/Support/EarlyFireDetection`
is confirmed the same group/category as `BoxTemperatureDetection`/`TemperatureDifference` (a
concurrent session working FR-8.9 in this exact window independently confirmed the same three
attributes are siblings under one real device's `attributes.cgi`, see that section's own note below).
Real architectural difference from FR-8.8/8.9 though: Coordinate/Difference fetch their rule data
*eagerly*, the moment the capability is detected, regardless of whether the row's own toggle is ever
switched on (the toggle only hides/shows already-flowing data). Early Fire Detection's own SUNAPI REST
calls (`getEarlyFireDetectionConfig()`/`getEarlyFireDetectionOptions()`, plus the 1s `action=check`
poll) instead only start once the player's "Early Fire Detection" Show/Hide toggle is actually turned
on, per the user's explicit spec ("Show인 경우... 요청하여 파싱") — so this repo needed a new event-driven
module (`earlyFireDetection.ts`) rather than a plain one-shot fetch inline in `initSunapiManager()`'s
promise chain the way FR-8.9's `getTemperatureDifferenceRules()` call is.

**Two `eventsources.cgi` view endpoints requested without `Channel=`**: unlike FR-8.9's
`getTemperatureDifferenceRules(channel)` (which appends `&Channel=<N>`), the user's own exact URLs for
`earlyfiredetection`/`earlyfiredetectionoptions` (`action=view`) omit the query param entirely — kept
literal rather than "corrected" to match FR-8.9's shape, since the two endpoints may simply behave
differently (return every channel vs. one). The companion repo's `SunapiManager` picks the connected
channel's entry out of the full response array client-side instead of assuming `[0]`.

**Multi-session note** (see FR-8.9's own section above for the fuller writeup from that side): this
feature was built in parallel with a separate concurrent session's Temperature Difference (FR-8.9)
work, touching the same shared files (`device.ts` here; `SunapiManager.ts`/`RTSPOverWebSocket.ts`/
`OnvifOverlay.ts` in `@melchi45/rtsp-over-websocket`). Landed compatibly — this session's own
`earlyFireDetection` capability wiring in `device.ts` sits right alongside FR-8.9's
`temperatureDifference` block without conflict, and both sessions' companion-repo changes type-check
and build together cleanly (`npm run build:player` → `build:no-shared-v2` → `build:shared-v2`, all
clean; both `dist/` targets' `window.js` and vendored `external-lib/.../rtsp-over-websocket.esm.js`
confirmed via `grep` to carry both features' new symbols). See `@melchi45/rtsp-over-websocket`'s own
`MEMORY.md` for the full technical writeup (coordinate-space assumption, box-vs-polygon rendering
choice, why the poll lives in `SunapiManager` rather than `RTSPOverWebSocket`).

**Follow-up, same day**: the user reported that `stop()` needed to also reset the "Smoke"/"Early Fire
Detection" switches themselves back to Off (not just hide their overlay) — fixed entirely inside
`@melchi45/rtsp-over-websocket`'s `RTSPOverWebSocket.stop()` (no `wisenet-camera-discovery`-side
change needed), which now also calls the switches' `setValue(false)` and, for Early Fire Detection
specifically, hides its own overlay flag, clears the cached rule/reading data, and dispatches
`earlyfiredetectionshow` so `earlyFireDetection.ts`'s poll actually stops. See that repo's own
`MEMORY.md`/`docs/SRS.md` REQ-PLY-125 for the full writeup. Verified with the same
`build:player` → `build:no-shared-v2` → `build:shared-v2` sequence, all clean.

**Second follow-up, same day — `stop()` alone wasn't enough**: the user reported the `action=check`
poll *still* firing after playback stopped. Real cause: the poll runs on this page's own
`state.getSunapiManager()` instance, whose lifecycle is the *SUNAPI connection*, not the RTSP stream
`player.stop()` covers — turning `#use_sunapi_client_checkbox` off, or reconnecting via
`changehostname`/`changeport`/`changehttptype`/`changechannel`/the checkbox's own On branch, never
calls `player.stop()` at all, so a poll started for a previous connection just kept running.
`@melchi45/rtsp-over-websocket` extracted the reset logic into a public `stopEarlyFireDetection()`
method (REQ-PLY-126); `device.ts` now calls it directly from `on_change_use_sunapi_client()`'s Off
branch and from `initSunapiManager()` itself (the one place every reconnect path funnels through, so
a single call there covers all of them rather than needing one per trigger). **How to apply**: when a
poll is driven by a UI toggle but the poll's own resource (here: a SUNAPI connection) has a different
lifecycle than the toggle's host element (here: the RTSP player), tie the stop condition to every real
teardown/reconnect point of the *resource's* lifecycle, not just the host element's most obvious
"stop" method.

## Box Temperature Detection ROI overlay (FR-8.11) — first capability flag in this family that isn't a plain `attributes.cgi` read

Added 2026-09-15, requested directly by the user with a real device capture as proof (also the "Onvif
Event" menu consolidation, REQ-PLY-135, on the `@melchi45/rtsp-over-websocket` side). This repo's own
change is small: inside the existing `if (player.temperatureDetection)` block (FR-8.8), a new eager
`state.getSunapiManager().getBoxTemperatureDetectionConfig(connectedChannelIndex)` call sets
`player.temperatureRoiEnable`/`player.temperatureRois`.

**What's actually new, worth flagging for the next similar feature**: every prior FR-8.x capability
flag (FR-8.8/8.9/8.10) reads `attributes.cgi` — already fetched once per reconnect, synchronous from
this function's own perspective. `Enable` here is the first one that ISN'T — it only exists in
`eventsources.cgi`'s own runtime `action=view` response, requiring a real second fetch. It also gates
*three* rows jointly (Coordinate/Difference/the new Temperature row) rather than just its own row —
confirmed by direct question to the user rather than assumed, since "disable the Temperature group"
was genuinely ambiguous between "just the new row" and "everything in the group."

**Verified**: full 3-step sequence per this file's own `external-lib/` gotcha entry above —
`npm run build:player` (rtsp-over-websocket) → `npm run build:no-shared-v2` → `npm run build:shared-v2`,
all clean. `grep` confirmed `getBoxTemperatureDetectionConfig`/`temperatureRoiEnable` (survive
minification as class method/property names) and the literal topic string
`RuleEngine/Radiometry/TemperatureAlarm`/`boxtemperaturedetection` (survive as string constants) in
both `dist/chrome-extension/` and `dist/nodejs/examples/public/`'s vendored
`external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js` — the internal parser function name
itself (`parseOnvifTemperatureAlarmEvents`) does NOT survive minification (a local, non-exported-class
symbol), which is expected and not itself a sign of anything missing; don't rely on grepping for those
kinds of names to verify a shipped build. See `@melchi45/rtsp-over-websocket`'s own `MEMORY.md` for the
full technical writeup (the new SUNAPI endpoint's real JSON shape, `PolygonCoordinates` vs
`Coordinates`, the three-state red/green/neutral-gray color design).

## Motion Detection (FR-8.12) — a follow-up message reversed REQ-PLY-131's own "no capability gate" answer, and the build verification hit the native-host lock gotcha mid-session

Added 2026-09-15, requested directly by the user in a message separate from the one that shipped
REQ-PLY-131 (the "Motion Detection" row's original version) earlier the same day. Two things worth
recording:

**A confirmed design answer got reversed by a later message, not contradicted by a bug.**
REQ-PLY-131's own `AskUserQuestion` round explicitly asked whether the row should apply to every
channel always or be capability-gated, and the user picked "always" at the time. The follow-up message
gave a real `attributes.cgi` capture (`<attribute name="VA.MotionDetection" type="bool" value="True"
.../>`) and asked for the row to be gated on it after all — this is a legitimate revision, not a
contradiction to flag or push back on; `device.ts`'s new `detectMotionDetectionSupport()` just reuses
the same `detectEventsourceSupportFlag()` helper every other FR-8.x capability check already shares,
against `Eventsource/Support/VA.MotionDetection`.

**Cross-repo REQ ID hygiene mattered here too** (see `@melchi45/rtsp-over-websocket`'s own `MEMORY.md`
for the fuller story): a concurrent session was active in that repo shipping FR-8.11's own
REQ-PLY-134/135 work while this follow-up was being written, so confirming the actual next-free
`REQ-PLY-*`/`FR-8.*` numbers (via `grep` immediately before writing, not from memory of what was true
earlier in the conversation) was necessary — this became REQ-PLY-136/FR-8.12, not the
REQ-PLY-132/FR-8.9-shaped guess an out-of-date mental model would have produced.

**Verified, with a real gap**: `npm run build:player` (rtsp-over-websocket, `tsc -b` + `vitest run`
clean) → `npm run build:shared-v2` → `npm run build:extension`, both type-check clean. Could NOT
complete this file's own documented mandatory 3-step sequence's `npm run build:no-shared-v2` step —
its `rm -rf dist/chrome-extension` failed repeatedly with `Permission denied` on
`dist/chrome-extension/native-host` (`CLAUDE.md`'s own "Environment gotchas" entry: something on the
Windows side, almost always Edge/Chrome with the extension loaded, was holding that folder open at the
time), so the vendored `external-lib/rtsp-over-websocket.esm.js` copy inside `dist/` was never
confirmed to actually carry `getMotionDetectionConfig`/`motionDetection`/`motionDetectionRois` this
session. **How to apply**: don't treat `build:shared-v2`/`build:extension` alone as equivalent to the
full 3-step sequence's own verification value — they confirm this repo's TypeScript compiles against
whatever `@melchi45/rtsp-over-websocket` build already happens to be sitting in `node_modules`
(symlinked to the sibling repo via `file:../rtsp-over-websocket`), not that the *newest* player build
actually made it into `dist/`'s shipped, vendored copy; a full `npm run build:no-shared-v2` (or
`npm run build`) is still owed once the native-host lock clears.

**Follow-up, 2026-09-16**: the lock cleared on its own by the next session (closing the browser, per
the gotcha's own note, is the usual fix) — `npm run build:no-shared-v2` → `npm run build:shared-v2` ran
clean, and `grep` confirmed `getMotionDetectionConfig`/`motionDetectionRois`/`clip-path` (the REQ-PLY-137
fix that landed in the meantime, on top of REQ-PLY-136) present in both `dist/` targets' vendored
`external-lib/rtsp-over-websocket.esm.js`. No `device.ts` change was needed for REQ-PLY-137 itself — it
only touches how `OnvifOverlay` renders the `rois` this repo already passes through unchanged.

## Motion Detection ROI shape type (FR-8.13) — the first `attributes.cgi` capability flag in this whole family that's device-wide, not per-channel

Added 2026-09-16, requested directly by the user as a same-day follow-up right after REQ-PLY-137
(exact-polygon ROI rendering) shipped, with the exact `attributes.cgi` attribute given
(`<attribute name="ROIType" type="enum" value="Polygon" accesslevel="admin"/>`). Worth recording because
it broke an assumption every earlier FR-8.x capability flag in this feature area shared without anyone
having to think about it: `BoxTemperatureDetection`/`TemperatureDifference`/`EarlyFireDetection`/
`VA.MotionDetection` are all **per-channel** (`Eventsource/Support/<Channel N>/<Flag>`,
`detectEventsourceSupportFlag()`'s own `parseAttributeSectionByChannel` call). `ROIType` (and its
sibling `MaxROI`) are **device-wide** instead — confirmed, same trick as REQ-PLY-136's own
`VA.MotionDetection` lookup, by `grep`-ing the player library's `AttributeService.ts` first:
`mAttributes.ROIType = xmlParser.parseAttributeSection(response.data, 'Eventsource/Support/ROIType')`
uses `parseAttributeSection` (no channel indexing at all), not `parseAttributeSectionByChannel`. Had
this not been checked and `detectEventsourceSupportFlag()` been reused as-is (with a `channelIndex`
that doesn't apply to this flag), the per-channel `Channel[N]` lookup would have silently found nothing
and always fallen through to the "not found" default — a plausible-looking bug that would only surface
as "the ROI still looks wrong" on some devices, hard to distinguish from REQ-PLY-137's own already-fixed
issue.

**How to apply**: don't assume a new `attributes.cgi` flag shares its sibling flags' scope (per-channel
vs. device-wide) just because it lives in the same `Eventsource/Support` group/category — check
`AttributeService.ts`'s own parse call (`parseAttributeSection` vs. `parseAttributeSectionByChannel`)
for that *specific* flag before writing a new `detect*()` helper, same as always confirming the XPath
itself rather than guessing.

## `npm run build` fails with `SyntaxError: Unexpected token '?'` inside `tsc.js` itself — this WSL environment's default `node` is v12, too old for the installed TypeScript

Hit 2026-09-16 while building the new `textarea-search` component. `node --version` (plain `/usr/bin/node`,
what a bare `node`/`npm run build` invocation picks up on `PATH`) resolves to v12.22.9 — old enough
that TypeScript's own compiled `tsc.js` (which uses `??` internally) fails to even *load*, throwing a
raw `SyntaxError` inside `node_modules/typescript/lib/_tsc.js` before any of this repo's own code runs.
This is an environment/PATH issue, not a project or code bug — nvm has newer versions already installed
(`~/.nvm/versions/node/`, v20.20.2 and v22.23.2 confirmed present this session). Fix: `export
NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 22` before any `npm run build*`/`npm run start` in
a fresh shell — this session's default shell does NOT appear to auto-load nvm's newer version (no
`.nvmrc` in this repo pins one either). The two empty, untracked `node`/`npx` files sitting at the repo
root (`git status`, dated 2026-09-07) are a red herring, not the cause — they're empty regular files, not
shell shims, and `which node`/`which npx` both resolve to `/usr/bin/node`/`/usr/bin/npx` regardless of
their presence.

**How to apply**: if `npm run build`/`npm run start`/any `npx tsc`/`npx vite` invocation fails with a
`SyntaxError` pointing *inside* `node_modules/` (not this repo's own `src/`), check `node --version`
first — `nvm use 22` (or 20) before retrying, rather than assuming a real compile error or a broken
dependency install.

## `instanceof`-narrowing on a `let`/`const` from `document.getElementById()` does NOT survive into a nested `function` declaration's body

Hit 2026-09-16 writing `src/component/textarea-search/textarea-search.ts`'s `mountTextareaSearch()`:
`const target = document.getElementById(id); if (target === null || !(target instanceof
HTMLTextAreaElement)) throw ...;` narrows `target` to `HTMLTextAreaElement` for the rest of that
function's *own* body, but a nested `function revealMatch() { target.setSelectionRange(...); }`
declared later in the same outer function body saw `target` back as the *original* `HTMLElement`
type (`tsc -p src/shared-v2/tsconfig.window.json` failed: `Property 'setSelectionRange' does not
exist on type 'HTMLElement'`) — TypeScript's control-flow narrowing doesn't carry into a separate
function scope, `const`-ness notwithstanding, since the nested function could in principle be invoked
later after conditions changed (even though nothing here actually does that). Fix: rebind the
narrowed value to its own separately-declared, explicitly-typed `const` right after the guard
(`const target: HTMLTextAreaElement = targetEl;`, shadowing/replacing the original union-typed
binding) — every closure that captures *that* `const` sees the concrete type directly, no narrowing
required.

**How to apply**: whenever a `document.getElementById()` result gets narrowed via an `instanceof`/
`=== null` guard and then used inside a `function`/arrow function declared later in the same scope
(a very common shape for this codebase's `mount*()` components, which all define inner event-handler
functions after their initial element lookups), give the narrowed value its own explicitly-typed
`const` right after the guard rather than trusting the narrowing to reach every closure below it.

## `textarea-search`'s `revealMatch()` calling `target.focus()` would have broken typing in its own search input — caught before shipping, not by a user report

Written 2026-09-16 while implementing `src/component/textarea-search/`'s search bar
(`docs/textarea-search-component/`). The first version called `target.focus({ preventScroll: true
})` right before `target.setSelectionRange(...)` in `revealMatch()`, reasoning that the native
textarea selection only renders in its vivid "active" color while the element has focus. Missed
until a design-doc review pass (not testing): `revealMatch()` runs on **every keystroke** in the
search `<input>` itself, via `runSearch()`'s `input` event listener — so focusing the target
`<textarea>` on every match would immediately steal focus back out of the search input the user is
actively typing into, meaning only the *first* character of any query could ever be typed before
focus jumped away. This would have shipped as "the search box is broken, you can only type one
letter" had it reached real use. Fix: dropped the `.focus()` call entirely —
`setSelectionRange()` still sets/shows the selection without moving focus (rendered in the
browser's own muted "inactive selection" color when unfocused, still clearly visible), which is
also the more correct behavior anyway (the user's focus should stay wherever *they* put it, not
wherever the script last selected something).

**How to apply**: any DOM method that can move focus (`.focus()`, sometimes `.select()`/`.click()`
on a different element) called from inside a handler that itself runs while another element likely
has focus (an `input`/`keydown` listener on a text field, in particular) needs a second look before
shipping — trace whether calling it would blur the field the user is presumably mid-interaction
with. This class of bug is easy to write (each piece looks locally correct) and easy to miss without
either tracing the actual call chain by hand or interactively trying to type more than one character.

## Setting `.value` on a focused `<textarea>` can silently reset its own `scrollTop`/selection — a gating flag that only guards a SEPARATE explicit scroll assignment does not prevent this

Found 2026-09-16, reported by the user as "the scroll doesn't stop" against
`src/component/textarea-search/`'s sticky-scroll-pause feature, right after the previous
`target.focus()` entry (above) was fixed — turned out to be a *second*, independent bug behind the
same symptom, not a re-occurrence of the first one. `helpers.ts`'s `scrollbottom()` correctly skips
its own explicit `psconsole.scrollTop = psconsole.scrollHeight - psconsole.clientHeight` line
whenever `shouldAutoScrollToBottom()` is false — but `appendLogPanelLine()`'s own, separate
`el.value = next` assignment (which ALWAYS runs, unconditionally, one line earlier) can itself reset
the element's scrollTop/selection as a native browser side effect, most reliably reproduced while
the element currently has focus (e.g. the user clicked directly into the panel to read/select some
text). The gating flag was never in a position to prevent this — it only ever guarded one specific,
separate line of code, not every possible way the browser might move the view.

**How to apply**: when adding a "pause/skip this explicit scroll-to-bottom" gate around ONE
assignment, check whether anything ELSE in the same code path (especially any earlier `.value =`/
`.innerHTML =`/similar bulk-content reassignment on the same focusable element) has its own,
independent potential to move scroll position or selection as a native side effect — a flag that
correctly gates the assignment you added it for can still leave the bug fully intact if the browser
itself resets things one line earlier for an unrelated reason. Reproducing this kind of bug reliably
during testing may specifically require the element to have focus (an unfocused element didn't
reproduce it in this codebase's own Playwright testing) — don't conclude "not reproducible" from an
unfocused-only test pass.

## `#video-panel`'s size is locked to exactly the video element — never add UI inside it

Learned 2026-09-16 while planning `docs/settings-dashboard-component/`: the user's first request for
a new "Log" settings panel was to put it inside the left panel (`#video-panel`). `dynamicLayout.ts`'s
own comments (`applyLayout()`) state this panel's size must always be "exactly the video's own
aspect-ratio-driven height, never a fixed percentage of `#container`" — fixing a previously real,
user-reported gap/overflow bug (screenshot-verified at the time). Adding any new section inside
`#video-panel` grows its content size beyond just the video, which would very likely reintroduce that
exact bug. Caught by reading `dynamicLayout.ts`'s comments before implementing, not by testing — the
final design instead puts new page-level UI (`#app_header`) as a sibling of `#container` entirely,
outside its flex layout, and confirmed the settings content itself lives only in a modal, not a new
permanent panel anywhere in `#container`.

**How to apply**: before adding ANY new element inside `#video-panel` or `#control-panel`, read
`dynamicLayout.ts`'s own comments first — both panels have deliberate, bug-motivated sizing
constraints (`#video-panel`: locked to the video's own dimensions; `#control-panel`: the flexible
remainder) that new content can silently violate. New page-level chrome that isn't part of the video/
control split at all (headers, global modals) belongs OUTSIDE `#container`, not squeezed into either
side of it.

## File System Access API (`showDirectoryPicker`/`showSaveFilePicker`) works fine from this extension's `window.html` — verified, not assumed

Researched 2026-09-16 while building `docs/log-archive-component/`, since the user directly asked
whether it works in the extension (not just the nodejs page). Confirmed via web search (Chrome for
Developers docs, Chromium issue 40240444): both pickers work from extension pages; the one documented
failure (`showDirectoryPicker()`) is specific to extension **popups** (`manifest.json`'s
`default_popup`), which this extension doesn't use for `window.html` — it's opened via
`chrome.windows.create()` (a real, separate browser window), confirmed in `background.ts`. No
`manifest.json` `permissions`/`host_permissions` entry is needed either — it's a standard Web
Platform API gated by secure-context + user-activation, not a `chrome.*` extension API.

**How to apply**: don't assume a browser API "probably doesn't work in an extension" or "probably
needs a manifest permission" without checking — extension **pages** (options pages, `window.html`-
style separate windows, side panels) behave like ordinary web pages for most Web Platform APIs; the
real gotchas tend to be specific to service workers (no window context at all) or popups (too
short-lived/constrained for some multi-step flows like directory pickers). Check which of those
categories actually applies before ruling an API out.

## `rotate()`'s own-file guard (`writtenLength > 0`) means the write that CROSSES the threshold is never the one that rotates — the NEXT write is

Noted 2026-09-16 while writing `log-archive.ts`'s Playwright coverage: a naive test that writes one
chunk larger than the rotation threshold and then checks for a second file will fail, because
`flush()` only rotates when `entry.writtenLength > 0` (i.e. the CURRENT file has already received at
least one prior write) AND the incoming chunk would push it over — a single oversized first write to
a brand-new, empty file is deliberately never itself a rotation trigger (see `log-archive.ts`'s own
comment on why: rotating an empty file before it ever receives content achieves nothing). Testing
rotation for real needs at least two separate flushes: one to establish `writtenLength > 0` (even if
that first write alone already exceeds the threshold), and a second, separate one to actually trigger
the rotate.

**How to apply**: when testing or reasoning about this rotation logic, remember the threshold check
is evaluated *before* each write using the file's state *before* that write — "the file is now over
the threshold" and "the file rotates" are not the same event; rotation always happens on the write
*after* the one that pushed it over.

## "Scrolling doesn't reach the match" was actually TWO more bugs, not a re-occurrence of the earlier scroll-preservation fix — moving an element's own internal scrollTop does nothing if the element itself isn't visible on the page

Found 2026-09-16, reported directly by the user as still not being able to reach a revealed search
match after the earlier `appendLogPanelLine()` scroll-preservation fix (`MEMORY.md`'s own entry just
above) had already shipped — a *different* root cause, easy to conflate with that earlier one since
the symptom sounded identical at first ("scroll doesn't work"). The user's own framing turned out to
be the key: they described it as the textarea's scroll "freezing the page's scroll" and explicitly
asked to treat the two as separate concerns. Two real, previously-unfound bugs in
`textarea-search.ts`'s `revealMatch()`:

1. It only ever set `target.scrollTop` (the textarea's OWN internal scroll position) — it never
   checked whether the *panel itself* was currently visible within the page's own scroll chain
   (`.disclosure-content` → `#control-panel` → the window). If the panel was scrolled out of view,
   moving only its internal scroll was completely invisible to the user — no different from doing
   nothing at all from their perspective.
2. Independently, the internal scrollTop calculation itself (`lineIndex × lineHeight`) assumed every
   `\n`-delimited logical line renders as exactly one row — false for any line long enough to wrap
   (common for `fastJsonStringfy()`-serialized debug entries), so even when the panel WAS visible,
   the computed position could be meaningfully off whenever wrapped content preceded the match.

Fixed with `target.scrollIntoView({block:'nearest', inline:'nearest'})` (page-level, run first, never
touches the target's own scrollTop so it can't conflict with step 2) plus a hidden-mirror-`<div>`
"textarea caret position" measurement (`measureOffsetTop()`) replacing the naive line-count math.

**How to apply**: "the element's own internal scroll" and "is the element visible on the page at
all" are two completely independent concerns for ANY nested-scrollable UI (not just this textarea) —
fixing/testing one in isolation, as the earlier `appendLogPanelLine()` fix did, can leave the other
completely broken while looking like the same bug from a user's description alone. When a user
reports "scroll doesn't work" a second time after a scroll-related fix already shipped, don't assume
it's the same bug recurring — re-derive which of these two categories (or a still-different third
one) actually explains the new report, especially if their own description hints at a different
mechanism (here: "it's freezing the page's scroll," not "it drifts/moves on its own"). Also: never
assume "1 logical line = 1 rendered row" for scroll-position math against a wrapping text container —
check for wrapping explicitly (or measure directly, as `measureOffsetTop()` now does) whenever lines
can be arbitrarily long.

## "Preserving scrollTop" is not enough if something ELSE keeps shifting the content underneath that fixed position — a THIRD distinct bug behind the same "scroll keeps moving" report

Found 2026-09-16, reported directly by the user as a revealed search match's gutter tick continuously
drifting upward, AFTER both the `scrollIntoView()` fix and the line-wrap-aware `measureOffsetTop()`
fix (the two entries directly above) had already shipped. A genuinely different, deeper bug from
either of those: `helpers.ts`'s `appendLogPanelLine()` trims old content off the FRONT of the buffer
once it exceeds `LOG_PANEL_MAX_CHARS` (100,000 characters) — this shifts the position of every
character AFTER the cut, including whatever the user currently has revealed via search. Even though
`scrollTop` itself was already being carefully preserved (an earlier fix in this same file's own
history), the TEXT actually shown at that fixed pixel position kept changing underneath the user as
trimming continued — a fixed `scrollTop` value with progressively different content behind it is
functionally indistinguishable from continuous scrolling, even though the `scrollTop` property itself
genuinely never changed. Worth noting: this exact risk had actually been *named* in this repo's own
docs before it was reported as a real bug (`docs/textarea-search-component/DESIGN.md`'s "Why
`appendLogPanelLine()` also needs to preserve scrollTop/selection" closing paragraph, written when the
scrollTop-preservation fix shipped) — but dismissed there as a "rare edge case" gated behind the
100,000-character threshold. In practice, for any panel receiving content at a real rate (ONVIF
metadata above all, one append per video frame), crossing that threshold takes seconds, not rarely —
the documented caveat was directionally correct but badly underestimated how often it would actually
fire.

**How to apply**: "preserving a numeric scroll/position property" and "the content at that position
staying stable" are two DIFFERENT guarantees — fixing the first doesn't automatically give you the
second if anything else in the same code path mutates the underlying data in a way that shifts
positions (here: trimming from the front of a string). When a user reports the same class of symptom
a second or third time after a scroll-related fix already shipped, don't assume incremental
resistance to the fix — actively look for a DIFFERENT mechanism that produces the identical visible
symptom, especially one the codebase's own prior comments may have already flagged and then
dismissed as unlikely; being named once is a strong hint it's worth re-checking under real load
rather than trusting the original probability estimate. Also: a numeric threshold-gated "rare edge
case" claim should itself be checked against the ACTUAL rate of whatever crosses that threshold in
practice (events/second × time), not assumed rare just because the threshold number sounds large.

## Adding a new normal-flow sibling before a `height: 100%` element doesn't just "sit above it" — it silently overflows the fixed height and gets clipped, not scrolled

Found 2026-09-16 (reported by the user with a screenshot) while adding `#app_header` (the Settings
Dashboard's gear-icon header, `docs/settings-dashboard-component/`) as a new element before
`#container` in `window.html`. `window.css`'s `html, body { height: 100%; overflow: hidden; }` was
written when `#container` was the ONLY child of `body` — with a second, real-height sibling added
before it, `body`'s own fixed `100%` height doesn't automatically shrink to make room; the header
just adds its own height on top, and the combined box overflows `body`'s fixed height by exactly the
header's height. Because the overflow rule is `hidden`, not `auto`/`scroll`, this failure is
**silent** — no scrollbar appears to signal anything is cut off, the excess (here, the bottom of
`#control-panel` — worst case, the last panel, "ONVIF Information") is just gone from the rendered
page as if it were never there. Fixed by making `body` a column flex container
(`display: flex; flex-direction: column`) so the header (`flex: 0 0 auto`, content-sized) is
budgeted out of the fixed height first, and `#container` (`flex: 1 1 auto; min-height: 0`) claims
only whatever's genuinely left.

**How to apply**: `height: 100%` (or any fixed-height rule) plus `overflow: hidden` on a container is
only safe as long as its children's combined natural height never exceeds that fixed value — adding
a SECOND sibling to a container that previously had exactly one always needs this checked explicitly,
since the failure mode (silent clipping, no scrollbar, no console warning, no layout-obviously-broken
visual cue near the actual missing content since it just doesn't render at all) gives no signal that
anything went wrong short of a user noticing specific content is missing. When adding page-level
chrome (headers, toolbars) above an existing full-height layout, either make the new parent a flex/
grid container that budgets space explicitly (this fix), or switch the fixed-height rule to
`min-height` instead of `height` so it can grow to fit real content rather than clip it.

## Motion Detection ROI/event follow-up fixes (REQ-PLY-139) — no `device.ts` change needed, same as REQ-PLY-137

Added 2026-09-16, requested directly by the user with real device data (a stuck-blink report and a
screenshot showing a large filled ROI covering the video) within hours of FR-8.12/8.13 shipping. Both
fixes are entirely inside `@melchi45/rtsp-over-websocket` — a parser change (an inactive Motion
Detection event with no `Window` index, confirmed live, now clears every active window instead of
being dropped) and an `OnvifOverlay` rendering change (ROI boxes are hollow again — a real CSS border
for Rectangle-mode, an `evenodd` `clip-path` ring for Polygon-mode — instead of REQ-PLY-137/138's
filled interior). This repo's `device.ts` code (`player.motionDetectionRois`/`motionDetectionRoiType`)
is untouched by either fix, same "no wiring change needed" shape REQ-PLY-137's own entry already
established. Verified: `npm run build:no-shared-v2` → `npm run build:shared-v2`, `grep` confirmed
`onvif-motion-detection-roi-ring`/`onvif-motion-detection-roi-rect`/`path(evenodd` present in both
`dist/` targets' vendored `external-lib/rtsp-over-websocket/rtsp-over-websocket.esm.js`. See
`@melchi45/rtsp-over-websocket`'s own `docs/SRS.md` REQ-PLY-139/`MEMORY.md` for the full technical
writeup.

## Raising a paused-content memory ceiling (to fix a correctness bug) silently reintroduced a performance/CPU symptom that LOOKED like the original memory leak

Found 2026-09-16, reported directly by the user from a live screenshot of the ONVIF Information panel
(actively streaming, a search in progress) as "the browser slows down and eventually crashes." The
immediately-preceding fix in this file (`LOG_PANEL_PAUSED_MAX_CHARS`, raising the paused-panel trim
ceiling from 100,000 to 2,000,000 characters, to stop content shifting under a revealed match) was
itself correct and is NOT what leaked — but it changed a precondition an unrelated piece of code had
implicitly relied on. `textarea-search.ts`'s `notifyContentChanged()` is called unconditionally on
EVERY appended line (`helpers.ts`'s `scrollbottom()`/`scrollbottomrtsp()`/`scrollbottomonvif()`), and
ran its real work — a full `findMatchingLines()` regex scan over the ENTIRE target value plus a full
gutter DOM rebuild — synchronously, every single call. Against the old 100,000-char cap this was
cheap enough not to matter; once a paused/searching panel could grow to 2,000,000 chars, the exact
same per-append recompute got dramatically more expensive, AND kept running at the same
per-video-frame rate a busy ONVIF feed produces (potentially dozens of times per second) — a
compounding cost that scales with BOTH the new, larger buffer ceiling and the source's frame rate at
once. Fixed by throttling the actual recompute (not the notification call, which stays cheap/O(1)) to
at most once per 500ms — a "schedule once, ignore further calls until the timer fires" coalescing
pattern (`NOTIFY_CONTENT_CHANGED_THROTTLE_MS` in `textarea-search.ts`).

**How to apply**: when a memory-bound fix works by RAISING a size ceiling (rather than adding a cap
that didn't exist before), audit every OTHER piece of code that runs proportional to that same
buffer's size on every mutation — a per-append O(1) amortized cost against the old, smaller ceiling
can become a real, user-visible performance problem against the new, larger one, even though nothing
about that other code changed at all. A user report that sounds identical to a previously-fixed
memory leak ("browser slows down/crashes") is not necessarily the same bug recurring or the fix being
insufficient — profile/reason about what actually scales with the new ceiling before assuming the cap
itself is leaking; see also the "actively look for a DIFFERENT mechanism" lesson in the "Preserving
scrollTop is not enough..." entry above, same principle applied one level up the causal chain.

## A pause/"don't disturb" gate keyed only on scroll position and search-active state missed a THIRD real reason a user doesn't want content mutated out from under them: an active manual selection

Found 2026-09-16, reported directly by the user as Ctrl+A immediately followed by Ctrl+C copying
nothing/stale content while a log panel was actively streaming (its "Use" checkbox still checked).
`textarea-search.ts`'s `shouldAutoScrollToBottom()` — which `helpers.ts`'s `appendLogPanelLine()` also
consults to decide whether to preserve `scrollTop`/selection around its own `.value =` reassignment —
only ever considered two conditions: scrolled away from the bottom, and an active search query. Both
were false for the ordinary case of a user sitting at the bottom of a streaming panel and just
selecting text to copy — so the very next incoming line's `.value =` assignment silently collapsed
the selection back to a caret, often within milliseconds for a high-frequency source. Fixed by adding
a third condition, tracked via the target's native `select` event (`hasManualSelection`), folded into
the same `shouldAutoScrollToBottom()` check everything else already gated on — required zero changes
to `helpers.ts` itself, since its preserve-position logic already keyed entirely off that one function.

**How to apply**: when a component's "is the user actively engaged with this content right now" gate
is built from multiple OR'd conditions, each one discovered from a separate bug report over time
(here: scroll position, then search-active, now selection), treat that pattern itself as a signal —
audit whether there's a comprehensive underlying concept (something closer to "does the user have any
form of manual engagement with this element right now") rather than only patching the specific
symptom of whichever report just came in. A native DOM event that already exists for the exact state
you need (`select`, here) is worth checking for before inventing a custom polling/tracking mechanism.

## A THIRD, genuinely different root cause behind "ONVIF Information memory keeps climbing" — re-trimming the whole buffer on every single over-cap append, not a logical size leak

Found 2026-09-16, reported directly by the user AFTER both `LOG_PANEL_PAUSED_MAX_CHARS` (raising the
paused-panel trim ceiling) and `notifyContentChanged()`'s 500ms throttle (the two entries directly
above) had already shipped — memory kept climbing specifically while the ONVIF Information panel was
actively receiving data. Re-verified the cap itself still genuinely held (it did — this wasn't either
earlier fix silently regressing). The actual cause was in `helpers.ts`'s `appendLogPanelLine()`'s trim
*condition*, `if (next.length > cap)`: once a panel reaches its steady-state size (near-instant for a
per-video-frame source), one more appended line always pushes it back over `cap` again immediately —
so this condition is true on essentially **every single call**, meaning the full `el.value` read-back
+ `indexOf` boundary scan + `slice()` copy (each an O(buffer size) operation — up to 100,000 or, while
paused, 2,000,000 characters) ran on every single incoming frame, at whatever rate the camera sent
them. Not unbounded *reachable* memory (the logical content size was always correctly capped), but
sustained, high-frequency large-string churn — each trim flattens/copies a large string and
immediately produces the old one as garbage, fast enough to outpace how promptly the engine reclaims
it and a task manager reading reflects that back. Fixed with hysteresis: only actually trim once the
buffer exceeds `cap × 1.25` (not the instant it exceeds `cap`), but still trim back down to ~`cap`
when it does fire — same final bound, roughly a 10×-100× reduction in how often the expensive path
runs (`TRIM_HYSTERESIS_RATIO` in `helpers.ts`).

**How to apply**: this is the THIRD distinct root cause found behind the same-sounding "log panel
memory" report across this session (see the two entries above it) — each time, the *previous* fix's
correctness held up under re-verification, and the new report was a genuinely different mechanism
producing a similar-looking symptom. A capped/bounded buffer can still produce a "memory keeps
growing" symptom if something re-processes the ENTIRE buffer on every single mutation once it's near
its cap — check the *frequency* a bounded structure's own maintenance cost runs at, not just whether
the bound itself is correct, especially for a per-frame/high-frequency source where "every append"
means many times per second. This user explicitly asked for a *plan* before this fix (not an
immediate patch) — planned via `EnterPlanMode`/`ExitPlanMode`, including presenting the (rejected)
bigger alternative of decoupling the display from the retained buffer entirely, before implementing
the smaller, targeted hysteresis change. See `docs/textarea-search-component/DESIGN.md`'s "Trim
hysteresis: the cap itself was never the leak" for the full writeup.

## Motion Detection re-show wiring (FR-8.14) — new module mirrors `earlyFireDetection.ts` but is simpler, no poll involved

Added 2026-09-16, requested directly by the user right after FR-8.12/8.13 shipped. `motionDetection.ts`
is a near-copy of `earlyFireDetection.ts`'s own `onEarlyFireDetectionShow()`/`setupEarlyFireDetection()`
shape (listen for a player DOM event, re-fetch via `SunapiManager`, push the result back into the player
via a property setter) — worth noting the ONE place it's genuinely simpler, not just shorter: Early Fire
Detection's own listener has to branch on `!detail.visible` to *stop a poll*; Motion Detection's ROI
endpoint has no poll at all (a one-shot fetch, same as the pre-existing FR-8.12 eager fetch), so
`onMotionDetectionShow()` just returns early on `visible: false` with nothing further to do. Don't
copy the poll-stopping branch reflexively when porting this pattern to a future capability that also
has no poll — check whether the new endpoint actually needs one before assuming the template requires
it.

## Three "how often" fixes in a row missed that the expensive thing ran on EVERY append — `<textarea>` as a value to rebuild vs. a buffer to splice

Found 2026-09-17, after the user asked for a fundamental review of log-panel memory rather than
another cap tweak. Three consecutive fixes had already shipped against "memory keeps climbing"
(`LOG_PANEL_PAUSED_MAX_CHARS`, `notifyContentChanged()` throttling, `TRIM_HYSTERESIS_RATIO`) and each
one was individually correct — but all three changed only *how often* something expensive ran, and
none touched what ran unconditionally on **every single append**: `el.value + data + '\r\n'` followed
by assigning the result back. That is a full read of the buffer into a JS string, a full copy, and a
full write back, whether or not anything was trimmed. With the paused ceiling at 2,000,000 characters
and one append per video frame, that is tens of megabytes per second of large-string garbage. The
hysteresis fix in particular looked like it should have helped and barely did, precisely because it
only gated the scan/slice, not the copy.

Rewritten to treat the element as a buffer to splice rather than a value to rebuild:
`el.setRangeText(line, textLength, textLength, 'preserve')` to append, `setRangeText('', 0, n,
'preserve')` to trim, with a small per-panel numeric record (total length + each retained line's
length) so the trim boundary never needs a buffer scan. Per-append cost drops from O(buffer) to
O(line).

Four things verified in a real browser with a throwaway probe BEFORE the rewrite, because this file's
own TC-54 entry is a standing reminder that assumed `<textarea>` spec behavior has bitten here
before: `setRangeText()` is **not** limited by the markup's `maxlength="5000"`; it fires **no**
`input` event (critical — `debugPanels.ts` has a listener that would have truncated every panel to
5,000 chars); `'preserve'` keeps an existing selection intact across the splice (which is now what
makes Ctrl+A/Ctrl+C survive incoming lines, replacing a manual save/restore that could not correct
for a front-trim); and `setRangeText('', 0, n)` front-trims exactly `n`.

The subtle one that would have silently reverted the whole optimization: **the inserted length must
be re-read from `el.textLength`, never assumed from the appended string's own `.length`.**
`beautifyXml()` joins ONVIF metadata with `\r\n` and the element collapses each to a single `\n`, so
assuming the pre-insert length drifts the accounting by one character per embedded newline on every
append — at which point the self-healing "accounting disagrees with reality, rebuild from a full
read" path fires *every single time*, turning the optimization back into exactly the full-buffer read
it replaced. Caught by self-review before running, and now covered by TC-36, which asserts **ordering**
(a drifted offset splices new frames into the middle of the buffer) rather than total length, since
length alone cannot detect it.

Also found while mapping the data paths: **`#result` had no ceiling at all.**
`src/shared/scripts/socket.ts`'s `logStatus()`/`displayResult()` write it with `value +=` directly
and that file is reused unmodified from `src/shared/` (a documented Non-Goal to fork), so it never
went through `appendLogPanelLine()` and grew for the life of the page. Bounded now by hooking the
`discover` event `socket.ts` already dispatches on `window`.

**How to apply**: when a performance fix "should have helped" and measurably didn't, check whether it
gated the *frequency* of a cost while leaving a second, unconditional instance of the same cost in
the hot path — three rounds were spent tuning trim frequency while the per-append full-buffer copy
sat untouched a few lines above it. More generally, for any DOM element with a large text value,
prefer the in-place mutation API (`setRangeText`) over read-modify-write on `.value`, and treat
"derived bookkeeping that mirrors DOM state" as needing a cheap authoritative cross-check
(`textLength`) rather than trusting arithmetic that assumes the DOM stored exactly what you handed
it.

## SIP Call button outlived its SUNAPI connection; StartVMS failures were silent (2026-12-02)

Reported against a real device (192.168.44.40). Three separate things, fixed in `src/shared-v2/modules/sipCall.ts`/`device.ts`:
- Nothing ever turned SIP off: the `#sip_call_field` and `SunapiManager`'s 500ms `action=check` poll stayed alive after SUNAPI Off / init failure / reconnect. `resetSipCall()` now runs on all three. Teardown goes through the public `detectSipSupport(null)` (→ `supportSIP=false` + `stopSipCallPolling()`), because `stopSipCallPolling()` itself is private and `dettach()` would also null the client.
- `SunapiManager._callState`/`_testCallState` are private, survive reconnects, and the poll only dispatches on a change against *them*. So re-enabling the UI must render from the `callState`/`testCallState` getters, never a hardcoded `Idle`, or a device reporting the same value as the stale one never produces an event.
- `request()` resolves any HTTP 200, so a `{"Response":"Fail","Error":{"Code":610,"Reason":"Already in a call"}}` body from StartVMS was silently dropped. Now popped up. That 610 came from the camera's own SIP state machine being stuck in-call (`state=4` in its log), not from this page.

## BestshotFilter wiring: set via attribute, not the numeric property setter (FR-6.13)

`#bestshotfileter` + `#use_bestshotfilter` were two "Known dead controls" (disabled select, no
listener) in both UI trees. Wired in `src/shared-v2/` (`videoControl.ts`'s `setbestshotfilter()`/
`onchangeusebestshotfilter()`, v2.74 / DESIGN v1.97) to the player's existing bestshot filter — the
same "the capability was always there, just never called" situation as `#forward`/`#backward`.

Non-obvious bit, kept here so nobody "simplifies" it back: we set the filter through the
**attribute** (`player.setAttribute('bestshotfilter', select.value)`), *not* the public
`set bestshotfilter(v)` property, even though every sibling control (`#renderer_type`,
`#audio_encoder_mode`) uses a property. Two reasons:

1. `@melchi45/rtsp-over-websocket`'s `set bestshotfilter(v: number)` takes a **numeric** enum index
   (0..4) and validates it (`parseInt(String(v),10) < 0 || Object.keys(enum).length <= v` throws).
   The `#bestshotfileter` `<option>` values are **strings** (`Person`/`Face`/`FaceRecognition`/
   `Vehicle`/`LicensePlate`). The `RTSPOverWebSocketBestshotFilter` enum is NOT bridged onto
   `window` in this tree (unlike `RTSPOverWebSocketPlayType`/`PlayState`/etc. in
   `legacy-globals-bridge.js`), so there's no clean in-tree way to map the string to the index.
2. The player's `observedAttributes` includes `bestshotfilter`, and its `attributeChangedCallback`
   forwards the raw string straight to the private `setBestshotFilter(value)`, which lower-cases and
   matches `person`/`face`/`facerecognition`/`vehicle`/`licenseplate` — i.e. it's string-native.

Passing the string to the numeric property setter happens not to throw (its range check is
`false` for a `NaN`, then it calls the same private `setBestshotFilter`), but that's incidental —
the attribute path is the documented, string-accepting one. `#use_bestshotfilter` unchecked does
`removeAttribute('bestshotfilter')` → `setBestshotFilter(null)` → no filter. Not in
`dead-controls-deviation.spec.ts`'s `DEAD_CONTROL_IDS`, so no equivalence-test change was needed.

## Changing device/hostname/credentials kept connecting to the OLD camera (FR-4.11, 2026-12-14)

Reported: selecting 192.168.44.33 in the Discovery list after playing 192.168.44.32 (or editing
Hostname/Port/User/Password/Channel) still connected to .32. Two causes, neither visible from
`src/shared-v2/` alone:

- **`<rtsp-over-websocket>` caches its `StreamPlayer`.** `RTSPOverWebSocket.play()` builds
  `element.player` only when it is null, and `StreamPlayer`'s constructor captures the sunapiClient
  (RtspClient answers the RTSP 401 by asking THAT client's device to compute the digest via
  `security.cgi?msubmenu=digestauth`) and the `transportFactory`. Only a *non-null*
  `element.sunapiClient = …` assignment discards it; `= null` (device selection, SUNAPI Off) just
  detaches the element's SunapiManager, so the next Play kept using .32 for digest auth. Fix sets
  `element.player = null` directly (public field) — the same discard the library's own setter does.
  A cleaner fix would be the library's null branch discarding too; not done here because the library
  is a separate repo (`file:../rtsp-over-websocket`).
- **Nothing restarted a running stream**, and `initSunapiManager()` silently returned while
  `sunapiInitInFlight` — so a hostname edit made during the ~6-7-round-trip chain left SUNAPI bound to
  the old device. Now queued as one re-run (`state.sunapiInitRerunRequested`).

Behavior decided explicitly by the user (same day, after a first version auto-restarted Live): a
change while Playing/Paused **only stops** and drops the stale StreamPlayer — no automatic re-play;
the next manual Play connects with the new values. This also removed `videoProfile.ts`'s earlier
(v1.57) "restart a playing Live stream on profile pick" behavior — don't reintroduce either restart
without asking. (If it ever comes back: wait for the old session's `statechange` STOPPED before
play(), or the old StreamPlayer's `mediaRouter.terminate()` can hit the same `<video>`.) Not automated (TC-57 manual): the equivalence harness
has one fixture WS endpoint. While verifying, TC-10/TC-11 and TC-14 in `tests/window-ui-equivalence/`
were confirmed failing *without* this change too (pre-existing, not investigated here).

## Building from a lowercase drive letter bundled every module TWICE (2026-12-14)

On Windows, `npm run build` started from `e:\...` (Git Bash; VS Code's integrated terminal also
reports the workspace as lowercase `e:`) produced a `window.js` with each `src/shared-v2/` module and
`src/component/*` module included twice — the sourcemap's `sources` listed `state.ts`, `helpers.ts`,
`device.ts`, `textarea-search.ts`, … two times each. Rollup resolved the same file under both
`e:\` and `E:\` and treated them as different modules, so **module-level singletons split**: two
`state` objects, two textarea-search controller maps (helpers.ts's `shouldAutoScrollToBottom()`
queried the empty one and always got `true`, so log-panel pause/search-pause never worked in the
shipped build). Building from `E:\` (PowerShell) produced no duplicates. Fix: `scripts/build.js`'s
`ROOT = fs.realpathSync.native(...)` — canonical casing — since every child (tsc/vite) runs with
`cwd: ROOT`. **Check after any build-script change:** `JSON.parse` the built `window.js.map` and
confirm `sources` has no duplicates. Several equivalence-test failures previously written off as
"pre-existing" may have been this; not all re-verified (the old-page `src/shared` output needs a full
`npm run build`, blocked at the time by Edge holding `dist/chrome-extension/native-host`).

## TID-A801 (192.168.44.33) "won't play": the ONVIF log panel froze the page (FR-12.8, 2026-12-14)

Not a connection problem (RTSP to .33 was fine). That camera emits one large ONVIF metadata frame
per video frame; `changeonvif()` → `appendLogPanelLine()` read `scrollTop` on every line and
`scrollbottomonvif()` read `scrollHeight` synchronously — each a forced layout of a ≤100k-char
textarea of wrapped XML. CPU profile (CDP `Profiler`, driven by Playwright against a throwaway Edge
Canary profile with the unpacked extension) put 22–41s of a 25–46s window there; turning ONVIF
"Use" off made it play at 30fps. A **collapsed** `<details>` didn't help: reading geometry still
lays out its content. Fix: read `scrollTop` only when paused; scroll-to-bottom once per
`requestAnimationFrame`, skipped while the panel is closed (caught up on `toggle`). Deferring the
scroll then exposed textarea-search FR-1 treating content-driven `scroll` events as a user scroll-up
(latching "paused", which re-enabled the per-line `scrollTop` read) — so FR-1 now requires recent
user input (wheel/touch/pointer/key) to pause. Profile the **dev** build (`build:shared-v2:dev`):
in the minified one, inlining attributed the whole cost to `scrollbottomonvif()` alone.

## SIP call status over the SUNAPI WebSocket DataStream (FR-8.15, 2026-12-14)

hanwhavision/wisenet_product PR #939 added `get_sip_call_status` to the camera's WebSocket
DataStream (`ws(s)://<device>/ws/datastream`, JSON-RPC 2.0, `req_type` once/start/stop, 1s pushes
after start). `sipCallStatusSocket.ts` subscribes to it and stops `SunapiManager`'s 0.5s
`network.cgi?msubmenu=sipcall&action=check` poll — at the user's request.

Non-obvious points:

- **A browser WebSocket cannot authenticate to it.** The upgrade request gets `401` +
  `WWW-Authenticate: Digest`, and Chromium (Edge Canary 161) answers none of: URL userinfo
  (`wss://user:pw@host/...`), an auth cache primed by a prior XHR digest, or an extension's
  `chrome.webRequest.onAuthRequired` (+`webRequestAuthProvider`) — the listener is never even
  invoked for the WebSocket handshake. `Origin` is not the problem (Node `ws` with a
  `chrome-extension://` origin and a Digest header connects fine). So the socket goes through the
  native host: `wsOpen` gained optional credentials (one Digest retry) and `wsSend` gained
  `binary: false` (JSON-RPC needs text frames; the RTSP stream still sends binary). Extension-only;
  the nodejs example page keeps polling.
- **Polling is stopped only after `subscription_id` arrives**, and restarted if the socket drops.
  Firmware support can't be predicted — both lab units (TID-A800 .32, TID-A801 .33) report
  `99.99.99_20230305` yet have the endpoint — so it's try-then-fall-back.
- **Uses the package's TypeScript-private `stopSipCallPolling()`/`startSipCallPolling()`**
  (feature-detected at runtime). The public `detectSipSupport(null)` also stops the poll but flips
  `supportSIP` to false, which `resetSipCall()` relies on meaning "SIP off for this connection".
  If the package ever exposes a public pause/resume, switch to it.
- **Testing polling counts**: with the cert-bypass checkbox on, `SunapiManager`'s requests go
  through the native port, invisible to Playwright's `page.on('request')`; count them by wrapping
  `chrome.runtime.connectNative(...).postMessage` in the page. Plain HTTP with bypass off wasn't
  usable either: after one HTTPS visit the camera's HSTS header makes the browser upgrade
  `http://` SUNAPI requests to https, which then fail on the self-signed certificate.
- **SIP-capable models only** (user requirement): both the polling and the WebSocket run only when
  `attributes.cgi` reports `Network/Support/SIP`. The channel re-checks it on the start answer and
  before restarting polling, so a reconnect to a non-SIP model mid-handshake can't leave polling
  wrongly stopped or restarted.
- **Where the tests live**: the Playwright suite only drives the nodejs page (`IS_EXTENSION=false`,
  no native host), so the extension path's rules are unit-tested instead. That's why the logic is
  in the DOM-free `sipCallStatusChannel.ts` (transpiled in memory with esbuild by
  `tests/unit/sip-call-status-channel.test.js`), and `tests/unit/native-host-ws-digest.test.js`
  spawns the compiled host against a local Digest-protected `ws` server. Both run in
  `npm run test:unit`, which CI (`ci.yml`) and `release.yml` already run. Playwright
  `sip-call.spec.ts` covers the non-SIP model (TC-62) and the nodejs polling path (TC-63).

## Fisheye dewarp (FR-6.14, 2026-12-15)

`src/shared-v2/`-only on the page side. For cameras whose `attributes.cgi` reports
`Image/Support/FisheyeLens`, the page works out the lens and sets the player's `fisheye` property; the
player's own right-click menu then has a **Dewarp** group (Original / Dewarp / Panorama / Double Panorama /
Quad / Rotate / Hemisphere / 1O+3R / 1O+8R / 4R). See `docs/window-ui/SRS.md` FR-6.14 and DESIGN v2.03.

- **The dewarp UI lives in the player package, not here.** A first version (same day, never committed) had a
  page-side Dewarp switch and its own WebGL overlay; the user asked for the layouts in the player's context
  menu, shown only for fisheye cameras, so the rendering moved into melchi45/rtsp-over-websocket
  (`src/player/util/fisheyeDewarp.ts` math + `FisheyeDewarpView.ts` WebGL1 shader, element properties
  `fisheye`/`fisheyeDewarpMode`, event `changefisheyedewarp`). The page owns only the lens
  (`fisheyeLens.ts`) and the image-circle check. That package change must be published/linked for the menu
  to exist; with an older bundle the page reports "no Dewarp menu" in `#fisheye_status`.
- **SUNAPI has no FOV/projection.** Checked live on an XNF-A8014R (192.168.212.88): `attributes.cgi`
  gives only `FisheyeLens`/`DewarpedView`/view modes, and `image.cgi?msubmenu=fisheyelens` gives
  `LensModel=AL1`, `CameraPosition`, `RPLNumber` — `AL1` is an undocumented code. So the FOV and
  projection come from `fisheyeLens.ts`'s `FISHEYE_LENS_PROFILES`, keyed by `deviceinfo` `Model`.
  Only add an entry after confirming BOTH the FOV and the projection from a datasheet/product page;
  unknown models fall back to the package default (equidistant 170°) and are labelled "unverified".
  Only `CameraPosition=Ceiling` has been seen on a device; `Wall`/`Ground` are mapped by name (TODO in code).
- **The legacy 170° equidistant model was wrong for this camera.** Hanwha's product page lists the
  XNF-A8014R as 185° stereographic; at mid-radius the two differ by ~12.7° of ray angle. An attempt to
  measure the FOV automatically from the picture (plumb-line fit on ceiling grout lines, no OpenCV)
  could NOT tell 170° from 190°: selecting lines with any model just returned that model (selection
  bias), and model-free line chaining didn't yield enough long lines. Don't retry that as an
  "automatic FOV" feature without a calibration target; the table is the reliable source.
- **Why not the package's `Fisheye3D`/`Fisheye3DMulti`**: both preserve legacy `ReferenceError`s
  (`Fisheye3D` throws `livecanvas is not defined` every frame for a `<canvas>` source — the player's
  default renderer), use three@0.84 meshes and draw a single view. The new view is one fragment shader that
  computes each output pixel's ray and maps it through the lens projection, so every layout is just a list
  of viewports. All views are right-handed (right, down, forward) bases of the lens frame (x right, y down,
  z optical axis) — pure rotations, never mirrors; the package's vitest suite checks this per mount.
- **The test camera is installed facing UP** (the "floor" in its picture is the ceiling grid with lights)
  while configured `CameraPosition=Ceiling`, so with the reported mount its dewarped views are upside
  down. That is correct for the configured mount; forcing `mount: 'ground'` renders it upright (checked).
- **Statistics panel stays above the dewarp view** (z-index 1000 vs 1) on purpose — it is a panel the user
  turned on. In the small Playwright player it covers the right half, so TC-68 drags the bottom-left view.
- **SunapiClient text responses**: success is wrapped as `{ data }`, and without `isText` a
  `a.b.c=value` body is turned into a nested object. `fisheyelens` is requested with `isText=true`
  and parsed from the raw text.
- **Image circle check**: measured on a ≤256px copy, so it must be compared against that copy's size,
  not the original frame (a first version did the latter and always reported a 45% offset). "No circle
  found" is only logged — a WebGL canvas without `preserveDrawingBuffer` can read back blank.
- **Verification**: the camera became unreachable during the work (ping loss, HTTP/HTTPS resets), so the
  check used the real XNF-A8014R snapshot drawn into the player's canvas: all nine layouts render, straight
  lines come out straight, text reads unmirrored. A live-stream check on the camera is still pending.
- **Reading the player's WebGL canvas**: it has no `preserveDrawingBuffer`, and reading it from rAF returned
  blank pixels two frames after a draw (measured), so the dewarp view would flash black on a 30fps stream.
  The package's `CanvasRenderer` now signals `rtspframedrawn` after each draw and the view uploads in that
  same task. TC-70 simulates exactly this (WebGL canvas redrawn at 30fps outside rAF) and fails without it.

## Playwright equivalence suite: both sides were the same page, and CI never got that far (2026-12-15)

- **CI had never run it.** `ci.yml`/`release.yml` used Node 20, and `test:unit` passes globs to
  `node --test` (`"tests/sunapi/**/*.test.js"`), which only Node 21+ expands — every CI run failed there
  first. Moving to Node 22 exposed 18 Playwright failures that had piled up unseen.
- **Old side = new side.** Since `npm run build` chains `build:shared-v2` (a43e046), it overwrites
  `dist/nodejs/examples/public/` — the suite's "old page" — with the `src/shared-v2/` build (identical
  md5). Every "old page stays a dead control" deviation test then failed. `scripts/build.js` now also
  assembles the untouched `src/shared/` page into `dist/legacy-preview/` (not shipped), and
  `playwright.config.ts` serves the old side from there.
- **FR-4.10 port lock vs the mock server.** Selecting a device on the new page sets `#port` to 80/443,
  so SUNAPI went to `127.0.0.1:80` (refused) instead of the mock on 9301. `support.ts`'s
  `selectFirstDeviceBoth()` re-fills the mock port on the new page after the row click (the newer
  new-page-only specs already did this inline).
- **Tests older than later behavior changes**, updated to assert the current, documented behavior rather
  than "fixed" in the app: SRS v2.51 (Playback search only with SUNAPI On → reach `#timeline` via the
  Calendar), FR-4.6 `#use_gmt`, FR-4.10 scheme lock (TC-6/TC-12), FR-4.11 (hostname change re-inits, so
  TC-27 uses an unchanged `#password` change), f1b78a2 (one step click disables both step buttons).
- **Real bug it found (FR-15.5 v2.81)**: TC-28 failed only on CI — turning SUNAPI Off while
  `initSunapiManager()` was still running got undone by the chain's last step (re-checked the switch,
  re-attached `sunapiClient`). Local runs were too fast to land the Off click mid-chain; TC-71 holds
  `attributes.cgi` back 1.5s with `page.route` to make it deterministic. Fixed with
  `state.sunapiInitGeneration` (bumped by Off) + `applySunapiOffState()` re-applied by a cancelled chain.
- **TC-22 flake**: two pages in one browser competed for fullscreen; read each page on its own.
- **Debugging trap**: killing a running Playwright run left the next run's SUNAPI calls failing on both
  pages even though nothing was wrong; a clean rerun was fine. Check the mock server answers
  (`curl 127.0.0.1:9301/stw-cgi/attributes.cgi`) before chasing an app bug.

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

## FR-4.10's protocol lock never reached the player on https:// pages (2026-12-15)

Found on GitHub Pages: HTTPS radios, but SUNAPI went to `https://<host>:80/stw-cgi/attributes.cgi`.
`setupDevice()` applied the lock with `changehttptype()`/`onchangehttptype()`, which write through
`state.getSelectedPlayer()`. That is still `null` until `setupDiscovery()`'s `onPlayerSelect()`,
so both threw inside their own try/catch. `onPlayerSelect()` then copied the element's markup
default `port="80"` back into `#port`, and `player.https` stayed `false`. On an http:// page the
defaults already matched, which is why the nodejs server and the Playwright suite (both http://)
never showed it. The lock now writes `#port` and every player's `.port`/`.https` directly.
Anything else in a `setup*()` that writes via `getSelectedPlayer()` before `setupDiscovery()` has
the same trap.
Each write is skipped when the value already matches: the player fires `changeport` on every
`.port` assignment, even an unchanged one, and the resulting extra `onchangeport` debug line on
http:// pages failed equivalence TC-23 in CI on the first push of this fix.

## ONVIF event popups: pop on edges, not on messages (2026-12-16)

Requested directly by the user (window-ui SRS FR-12.9). Decisions that aren't obvious from the code:
- **Parsed page-side, not taken from the player.** The player package's `onvifMetadata.ts` only
  parses a few topics for its own overlays and exposes none of them; the public `meta` event gives
  `{ xml, json }` and `xml` is always set. A generic `DOMParser` parser covers every topic.
- **One `indexOf('NotificationMessage')` before any parsing.** `meta` can fire per video frame
  (TC-54a sends 400 analytics frames); only rare event payloads pay for `DOMParser`.
- **`Initialized` never pops.** It replays every property's current state on stream start, which
  would burst a toast per rule on every Play. It still records the state, so a following
  `Changed` true is not an edge.
- **An "off" without `tt:Key` clears every key under that topic + Source.** A real Wisenet motion
  off omits which window (see the player's `OnvifMotionDetectionEvent.windowIndex`).
- **Relay's state is `LogicalState="active"/"inactive"`, tnssamsung motion's is `Motion="1"/"0"`**,
  so the on/off reader accepts true/1/active/on and false/0/inactive/off.
- **Independent of `#use_onvif`.** That checkbox exists to cut log-panel cost; alerts must survive it.
- Testing gotcha: after clicking a toast's ×, the pointer stays over the stack, so the next toast
  appears under it and hover-pause keeps it alive. Move the pointer away before asserting
  auto-dismiss (TC-T2).

## Log dock: the four log panels moved under the video (2026-12-16)

Requested directly by the user (window-ui SRS FR-2.8). Non-obvious points:
- **Kept the `<details>`, didn't build a tab widget.** TC-23 (equivalence, both pages) and the
  log-archive tests click `#debug_disclosure summary`/`#onvif_disclosure summary` directly, so every
  summary must stay visible whichever panel is open. The open panel's *content* is absolutely
  positioned against `#log_dock` below the tab row; the `<details>` box itself stays a tab.
  `name="log-dock"` gives one-open-at-a-time for free, including `details.open = true` from script.
- **A textarea won't shrink from `rows="50"` with `flex-basis: auto`** inside that absolute box (stayed
  ~800 px in Chromium 153). And textarea-search wraps each textarea in `.ts-textarea-wrap`, so the
  wrapper must be the flex item (`flex: 1 1 0`) with the textarea at `height: 100%`.
- **Row mode now fits the video by height too** (`#video-panel` is a size container; `.video` width is
  `min(100%, (100cqh - 2px) * --video-aspect)`), set from `onResize()`. Width-only sizing let the video
  crowd out the dock. The player box still matches the video exactly — FR-2.6's no-letterbox rule.
- **Dock height is automatic until the user drags.** A fixed 320 px default in the narrow extension
  window left empty space around the width-limited video while the ONVIF log got 62 px (seen in Edge
  Canary against a real camera).
- `#stage` now holds the row split's `flex-basis` (was `#video-panel`); the persisted
  `wisenet-row-split-ratio` key is unchanged, so saved ratios carry over.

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

## Control panel: connection card, device summary, tabs (2026-12-16)

Requested directly by the user ("implement all" of a proposed Control-panel review; window-ui SRS
FR-4.12). Non-obvious points:
- **SRS FR-13 is Modals** — the new requirement is FR-4.12 (Control panel). Check the FR number is free
  before using it; this repo has collided twice already (FR-12.8, FR-2.7).
- **Connect is the SUNAPI switch + one `play()`**, so FR-4.11/FR-15.5 rules keep applying. Status comes
  from `device.ts` hooks; a failed chain only unchecks the switch, so its reason stays visible.
- **The failure codes are XHR statuses from the player package's `SunapiClient`**: 401 (after its one
  Digest retry), 490 (account lock), 408 (its 5 s timeout), 0 (never completed: wrong host/port, or a
  certificate the browser rejected — indistinguishable, so one message carries both hints).
- **Tabs hide whole subgroups**; ids are unchanged. Tests needing a control on another tab click its
  tab first. Row action glyphs are CSS `::before` because TC-4 compares row `textContent` with legacy.
- **Recent devices never store credentials**; a chip goes through the row-selection function, so the
  FR-4.10 port lock (80/443 outside the extension) applies to it too.


## Stream-stall loader and the player's one-listener-per-type rule (2026-12-16)

Reported directly by the user: the player's `div#loader.loader` stayed on screen after playback had
stopped (window-ui SRS FR-6.15). Non-obvious points:
- **The loader is the player package's**, not this repo's: with `element.loading = true` it appends a
  new `div#loader` on every `waiting` event, and skips removing it once the player is STOPPED. The page
  now sets `loading = false` and draws its own overlay (`streamLoader.ts`), shown only while PLAYING
  with no video progress for 2.5 s or an explicit `waiting` true. A proper fix in the package
  (melchi45/rtsp-over-websocket) is still open.
- **`RTSPOverWebSocket.addEventListener` keeps only ONE listener per event type** and silently ignores
  the rest; its `dispatchEvent` sets `target` but never `currentTarget`. A second module calling
  `element.addEventListener('statechange', …)` simply never fires — this is why FR-4.12's stream
  indicator never worked. Subscribe through `playerEventHub.ts`'s `subscribePlayerEvent()` (fed by
  `playerEvents.ts`'s `fanOut()`), and identify the player via `event.target`.
- **`#use_waiting_icon` is no longer a dead control** on the new page; TC-25's list dropped it.

## Playback UI cleanup (2026-12-16)

From a Playback-screen review the user asked for, then "implement all" (window-ui SRS FR-7.9,
event-timeline SRS FR-17). Non-obvious points:
- **`#timestamp_date`/`#timestamp_time` are hidden, not removed.** `videoControl.ts`'s STOPPED branch
  reads them to resume from the last position; the visible `#timestamp_readout` is text, because native
  time inputs render in the browser's locale ("오후 12시00분32.736초"). Selected Time's own time inputs
  are still native and still locale-rendered.
- **Go Live stops first and switches on STOPPED**, so the Playback-only STOPPED reset still sees
  `playType` PLAYBACK.
- **I Frame Only (fixed later the same day)**: `#iframe` used to share FR-6.4's FrameDrop handler, and the
  player's `iframe` attribute turned itself ON on any change (rtsp-over-websocket REQ-PLY-148 fixed that).
  `#iframe` now has `onchangeiframe()`, which restarts a running session through `runAfterStop()` because
  `iframe` is an RTSP URL parameter. The markup's `checked="false"` renders it CHECKED, so
  `playerEvents.ts` sets `checked` from the player at setup.
- **Mock data quirk for tests**: the calendar's recording day is not the day the timeline fixture
  covers (the fixture is anchored to server start time), so a playhead test must use a preset (1D)
  window, not the Calendar day's.

## Playback: per-frame timestamp work and superseded search replies (2026-12-16)

From a Playback screen efficiency review the user asked for, then asked to implement (SRS FR-7.7
v2.94 / FR-7.8.7, `docs/window-ui/DESIGN.md` v2.17):

- **`timestamp` fires per decoded frame, not per paint** — the stats overlay showed 20 to 230+ fps.
  `ontimestamp()` now only queues the newest value; `requestAnimationFrame` applies it once per paint.
  **The trap:** STOPPED (`videoControl.ts`) reads `#timestamp_date`/`#timestamp_time` to reset
  Playback's `startTime`, then removes them. With a frame still queued, it would read a stale position
  and the rAF would then re-create the readout it just removed, and PAUSED's cleared marker would be
  redrawn. Both branches call `flushPendingTimestampReadout()` first. Any future code that reads or
  clears the readout/marker must do the same.
- **Replies to superseded searches used to win.** Nothing checked whether a reply was still wanted:
  a slow Overlapped Id reply from an earlier day click overwrote `currentOverlappedIds` and fired a
  second `getTimeline()`. Generation counters now drop them. Requests are deliberately not aborted:
  `SunapiManager` has no `AbortSignal`, and cancelling mid-digest-handshake could make the
  shared-auth-counter race (see the FR-7.8.4/FR-7.8.5 entries) worse rather than better.

## Playback cleanup step 2: time text, speed direction, bestshot filter (2026-12-16)

Step 2 of the same Playback review (SRS v2.95, DESIGN v2.18, event-timeline SRS FR-17.5):

- **Chrome formats `<input type="time">` by browser locale, not the page's `lang`.** A Korean UI showed
  Selected Time as "오후 19시34분38초" — a 12-hour prefix on 24-hour digits — next to 24-hour labels
  everywhere else. There's no attribute that fixes that, so the two time fields are plain text with
  `normalizeTimeText()` (accepts `H:m`/`HH:mm`/`HH:mm:ss`, reverts otherwise). Keep `.value` as
  `HH:mm:ss`: `playback.ts` concatenates it straight into the player's `startTime`/`endTime`.
- **`+0.0x`/`-0.0x` were the same option.** `Number('-0.0') === 0` and the player's
  `resolvePlaySpeedEntry()` switch uses `===`, so both mapped to the 0x entry (no movement). Dropped
  when `#speed` became magnitude-only; `#speed_direction` carries the sign.
- **BestshotFilter is a display filter, not a search filter.** The review first proposed putting it by
  the timeline's Rule select; it sets the player's `bestshotfilter` attribute, so it went next to Show
  AI Bestshot instead.

## Playback step 3: timeline setData() and the search cache (2026-12-16)

SRS FR-7.6 v2.96 / FR-7.8.8, event-timeline FR-18, DESIGN v2.19:

- **The event-timeline component's FR-12 said a `setData()` had "no real benefit".** In use, every Rule
  change and day/preset search rebuilt the whole widget and dropped the zoom and collapsed rows. The
  component now has `setData()`; `mountEventTimeline()` itself still always builds a new instance.
  **Trap when editing the component:** `buildRows()` runs during mount, before the playhead/selection
  `let`s further down are initialized (TDZ) — it must not reference them; `clearRows()` (only called
  after mount) may.
- **`updateTimeline()` may only update in place the instance it mounted with the same callbacks**
  (`timelineMount`): callbacks are captured at mount, and the manual and Calendar flows pass different
  `onRangePresetSelect`s; the Calendar shell has none.
- **The search cache only covers fixed ranges.** Preset ranges are "now"-relative, so their keys never
  repeat. Cached reply objects are shared: anything reading them must copy, not mutate (the two
  current consumers do). TC-82c had to move from a repeated day click to the 1D preset because a
  repeated day click is now a cache hit with no request at all.

## Escape anywhere toggles the player's fullscreen (2026-12-16)

`@melchi45/rtsp-over-websocket`'s `RTSPOverWebSocket` constructor adds a `keyup` listener to `document`
that calls `toggleFullScreen()` for keyCode 27 (Escape) and 122 (F11), with no check of the event
target or `defaultPrevented`. Any Escape used by this page's UI therefore also flips the video
fullscreen. Found while writing TC-86 (SRS FR-7.8.9, the collapsed calendar's popup): after Escape
closed the popup, clicks "hit" `.video-container`, which had grown to the whole viewport. Fix used:
the calendar panel stops the `keyup` of the Escape it handled (a `keydown` flag, then
`stopPropagation()` on the matching `keyup`) -- **removed on 2026-12-22 with rtsp-over-websocket 1.1.20,
which no longer handles Escape (REQ-PLY-149); new Escape-to-close UI needs nothing special now.** Before that, any new Escape-to-close UI here needed the same, and
existing ones (modals, the settings dashboard) still trigger the toggle; a real fix belongs in the
player package (ignore Escape whose keydown was default-prevented, or only act when the player has
focus).

**On both pages `.fullscreen` reads `false` while the player is fullscreen** (measured 2026-12-17):
`true` right after `#fullscreen` is clicked, `false` about 100 ms later while `document.fullscreenElement`
*is* the player, `true` again after exiting. The cause is the page, not the player package (an earlier
version of this entry blamed the package; reading its source corrected that): on every fullscreen change
the player's `exitHandler()` dispatches `changefullscreen`, and FR-11.1's `onchangefullscreen()` (in
`screen.ts`, same in the legacy page) listens to it and flips `.fullscreen` again -- the "double-toggle
risk" FR-11.1 preserves on purpose. On exit the flip sets it back to `true`, whose setter calls
`toggleFullScreen()` again (no user activation by then; in the probe the page stayed out of fullscreen). TC-22 read the
value the moment `fullscreenElement` was set and sometimes caught it before that flip (about 1 run in 5);
it now waits until the value reads the same twice 100 ms apart, then compares the two pages. Separately,
the package's own `.fullscreen` getter doesn't track the real state either (fullscreen entered via the
keyup handler or the context menu leaves it `false`). Either way, use `document.fullscreenElement` to
tell whether the video is fullscreen. Both package problems are filed upstream as
melchi45/rtsp-over-websocket#6.

## Playback layout step 3: the timeline under the video (2026-12-17)

`#timeline` now lives in `#stage`'s `#playback_dock` (window-ui SRS FR-2.9), not the Video tab. Things
that weren't obvious:

- **The default row split makes `#stage` narrow.** `state.rowSplitRatio` defaults to 30, so at
  1280×720 the timeline gets ~370 px instead of the ~840 px it had in the control panel. That exposed
  two event-timeline bugs that the wide control panel had hidden (FR-20): the axis always drew 5
  intervals (labels overlapped), and the compact ≤ 768 px layout was a *viewport* media query, which
  never fires on a wide screen however narrow the widget is. Both now follow the widget's own width.
  The toolbar still wraps to four lines at that width. Since FR-2.10 Playback widens the column to at
  least 50% (a Playback drag is kept under its own key, `wisenet-row-split-ratio-playback`), so Live's
  narrow default stays untouched.
- **`logDock.ts` has to know about it.** The log dock's automatic height and clamp are computed from
  `#stage`'s height minus the video; without subtracting `#playback_dock` the two docks overflowed
  `#stage` and the video was squeezed. Its `ResizeObserver` also observes the dock: a `hidden` element
  reports 0×0, so toggling `hidden` fires it.
- **Margin on `#timeline`, not on the dock**, because `#timeline` stays `display:none` until the first
  search and a dock margin would leave an empty strip under the video.

## Connection card: label-above grid form (2026-12-16)

The user reported the connection inputs crowded to the left with too little spacing (window-ui SRS
FR-4.12.5). Non-obvious points:
- **`#device` and `#user` can't carry the layout themselves.** `session.ts`'s `onPlayerSelect()` sets
  their inline `display` to `block`/`none` (legacy behavior; TC-7 compares that `style` with the old
  page). So the v2.12 card's own `display: flex; gap: 8px` had never applied — one cause of the
  crowding. Spacing is now `margin-top` on `.connect-card > * + *`, and `#user`'s grid sits on an inner
  wrapper. Any future layout on those two elements needs the same treatment.
- **Breakpoints are a container query on the card**, not a media query: `#drag` resizes the panel.
- **An empty field on Connect is `attention`, not `failed`**: `checkUserAccount()` throws an AuthError
  before any request, so it gets an amber one-line "Enter the password to connect" and an
  `aria-invalid` input, instead of a red "Missing connection details" + the raw message.
- **`npm run build` and the extension's native host**: a running `wisenet-udp-host.js` (started by the
  browser) has its cwd in `dist/chrome-extension/native-host/`, so `rm -rf dist/chrome-extension` empties
  the folder and then fails on that directory, leaving the extension with no `manifest.json` until a full
  build succeeds. `node scripts/build.js node && node scripts/build.js shared-v2` is enough for the
  Playwright suite in the meantime.

## Capture modal: fit the image, in viewport units (2026-12-17)

Reported by the user with a screenshot: Capture during playback showed the image spilling out of the
modal, past its close button. `#capture` keeps the legacy `width="640" height="480"` attributes, the
shared `.modal-content-popup` is capped at 480 px, and nothing constrained the image to it (the legacy
page has the same markup and the same bug). Fixed in `css/control-panel.css`, scoped to `#myCapture`
(SRS FR-13.2, TC-89), not in `modal.css`, which `src/shared/` and `#myModal` share.
- **Why viewport units and not `max-width: 100%`**: the box is `width: fit-content`, so it sizes from
  the image's max-content width. A percentage limit is resolved only after that, so a tall image
  limited by `max-height` left the box at full width with empty bands beside it. `calc(92vw - 12px)` /
  `calc(88vh - 40px)` limit the image before the box measures it, so the box hugs it.
- **The close button needs its own row**: it is `float: right`; next to a block image it would sit on
  top of it. `display: block; text-align: right` puts it above the image instead.

## Phantom "modified" files on Windows: `core.filemode` (2026-12-22)

`git status` on the Windows checkout listed `src/chrome-extension/icons/icon-*.png`,
`native-host/install-host.sh` and `native-host/wisenet-udp-host.ts` as modified for days, and they
were carried as "uncommitted user changes". There was no change: the content hashes matched `HEAD`
and `git diff --raw` showed only `100755` → `100644`. The repository stores those five files as
`100755`, Windows has no executable bit, and this clone's `.git/config` had `core.filemode = true`
(likely from a WSL clone, where it is the default). `git config core.filemode false` cleared them.
Check `git diff --raw` before treating a binary or script "change" on Windows as real.

## Timeline clicks did nothing in Playback: four causes (2026-12-22)

Reported by the user ("Normal item click never changes Selected Time") and reproduced on a real
camera (192.168.44.40) by driving a separate Edge Canary profile with the unpacked extension through
Playwright (`launchPersistentContext`, channel `msedge-canary`, `--load-extension`; the camera's
self-signed TLS still needs the native-host bypass checkbox, `--ignore-certificate-errors` alone was
not enough for the extension's requests). The mock server could not show it: its Timeline items are
anchored to "now", outside the Calendar day the tests click, so tests now route their own items.
- **Live kept running under Playback.** Connect starts Live; the Live/Playback switch only changed
  `playType`. `onSelect` returned early while `PLAYING`, so every click was dropped. The switch now
  stops Live first (`runAfterStop`), and a single click applies while playing (SRS v3.02).
- **`itemsById` was never refreshed by `setData()`** (event-timeline FR-18, PR #22): after an
  in-place update a click resolved ids against the first search's items. Easy to miss because ids
  are just `Result` numbers, which repeat across searches.
- **Overlapping 2 px bars:** the last-drawn bar won the click. Now picked by time (FR-21).
- **The player resumes from frames that arrive after `stop()`.** `onRTSPOverWebSocketTimestamp()`
  sets `_localTimestamp` with no state check, so a late frame refills it after `stop()` cleared it,
  and `generateRTSPURL()` prefers it to `startTime`: picked 03:36, played from 01:48. Page-side
  workaround in `play()` (re-assign `startTime` when a newer pick exists); the package itself is
  unchanged.

## `changefullscreen` echo removed ahead of rtsp-over-websocket REQ-PLY-149 (2026-12-22)

The package fix for issue #6 (PR melchi45/rtsp-over-websocket#8) makes `.fullscreen` the real state
and its setter really enter/leave. This page answered `changefullscreen` with the same toggle as the
`#fullscreen` click (FR-11.1, from the legacy page); with the fixed package that echo exits fullscreen
right after entering it. The echo is gone (SRS v3.03); `changefullscreen` now only mirrors the state into
`#fullscreen`. Works on 1.1.19 too, so it can land before the package release. Checked in Edge Canary on
the real camera with both builds: fullscreen stays, the checkbox follows it, Escape on the calendar popup
does not enter fullscreen, and (new package) Stop then `element.play()` starts at the pick, where 1.1.19
resumed the stopped session (00:06:41 instead of 03:38:12).
- `node_modules/@melchi45/rtsp-over-websocket` on this machine is a **symlink to `../rtsp-over-websocket`**,
  so a full `npm run build` ships whatever that checkout last built, not the lockfile's 1.1.19. CI installs
  from the registry. Check the link before assuming which package build a local `dist/` contains.
- Once the package release is out: bump the dependency, then drop `videoControl.ts`'s `play()`
  `startTime` re-assignment (FR-6.9 v3.02 workaround for issue #7).

## 1.3.1: rtsp-over-websocket 1.1.20 and the workarounds it retires (2026-12-22)

1.1.20 ships REQ-PLY-149 (issue #6) and REQ-PLY-150 (issue #7). Removed here with the bump: `play()`'s
`startTime` re-assignment (FR-6.9 v3.02) and the calendar popup's Escape `keyup` swallow (FR-7.8.9).
Kept: the STOPPED rule that yields to a newer pick (`playingSession`), which is this page's own logic.
- 1.1.20 was published by running the package's `publish-player.yml` by hand: merging a package PR
  only runs the **beta** workflow; the real publish needs a `v*` tag or a manual dispatch.
- The dependency was bumped with `npm install <pkg>@^1.1.20 --package-lock-only`, which updates
  `package.json`/`package-lock.json` without replacing this machine's `node_modules` symlink to the
  package checkout.

## Timeline redesign "D", step 1: one-row toolbar (2026-12-22)

The user picked proposal "D" (A's one-row toolbar + day minimap, C's event list) from a design canvas
and approved a three-step plan with the recommended options: keep the app's event colors (not the
Hanwha Vision DS data colors the mockups used), list only the zoom window's events, collapse the list
on narrow hosts, keep the 1H–1Y presets, one PR per step. Step 2 adds lane sub-labels (event type from
`dynamicrulesoptions`, matched to `dynamicrules`' `EventSources`) and a tooltip -- check that mapping
against a real device's two responses first, an earlier design built on it was reverted. Step 3 adds
the event list and previous/next event.
- Step 1 (event-timeline FR-22) is CSS only. The toolbar DOM was already one flex row: it wrapped to
  three rows at the real ~780 px column because its content was wider, not because of the markup.
- Captions are hidden off-screen below 900 px with the clip pattern, not `display: none`, so screen
  readers keep them; TC-85 still reads their text.

## Timeline redesign step 2: sublabels, hover card, and a playhead drawn in the wrong place (2026-12-22)

- **Event type source.** A configured rule's `dynamicrules` entry already carries the localized type
  per source (`EventSources[].EventName_<Language>`, in the real-device shape the mock copies), so
  `dynamicrulesoptions` (`Type_<Language>`) is only the fallback, then the raw `Type`. Not checked
  against a live camera in this step (no credentials in that session).
- **The playhead was offset on narrow hosts since FR-20 (v2.23).** `event-timeline.ts` assumed a
  150 px label column (`ROW_HEADER_WIDTH_PX`) for the playhead, its drag and the double-click time,
  but CSS narrows the column at ≤ 768 px -- which, once FR-20 made that a container query, is the
  usual width under the video. Now measured from the axis spacer (`rowHeaderWidthPx()`).
- **Fixing it broke TC-92a**, which is the useful part: the playhead now sat exactly on the first
  item's start (where a fresh mount puts it), and its 9 px drag hit area swallowed clicks on that
  item. An unmoved press on the hit area is now forwarded as a click to what lies under it. Any
  future pointer-events element over the rows needs the same check.
- Items lost their `title` (it doubled the hover card); tests read `aria-label` instead.

## Timeline redesign step 3: event list and previous/next event (2026-12-22)

- **Opt-in, page marks what is listed.** The component only lists when mounted with `eventList: true`
  and leaves out rows marked `listed: false`; `playback.ts` marks Normal, since recording segments are
  not events and would crowd the list. Event-timeline FR-24, window-ui FR-7.9.10.
- **Where the buttons go.** Prev/next and the "Events" toggle sit under the row labels (axis row
  spacer), not in the toolbar: TC-93 pins the toolbar to one row at the usual width.
- **List height without a layout loop.** `contain: size` (with a 120 px floor) lets the list take the
  rows' height and scroll, instead of a long list growing the widget.
- **Overview-row picks have the bare id.** Items are duplicated into the detail rows as
  `<id>__group`; the list matches both, or a bar picked in ALL EVENTS would not mark its entry.
- **Scroll the entry, not the page.** The selected entry is kept visible by setting the list's
  `scrollTop`; `scrollIntoView()` would also scroll the page.
- Not checked against a live camera (no credentials in that session).

## Timeline hover card cut off under the last row (2026-12-22)

Checking a real camera (TNM-C2712TDR, one Rule12 row) showed the FR-23 card running past the widget's
bottom, where `#playback_dock` (`overflow: auto`) clips it. The card now flips above the item when it
would cross the widget's bottom (event-timeline FR-23.5, TC-99). The same check showed the Rule<N> =
`Rule` + 1 mapping and `EventName_<Language>` (only present when `Language=` is sent) hold on that
device: Timeline `Rule12` is `dynamicrules` `Rule: 11`, "움직임 감지", CH1.

## Timeline redesign step 4A: the approved layout, applied for real (2026-12-23)

After steps 1-3 the user compared the extension with proposal D and found the design "not applied":
the steps had added D's pieces (one-row toolbar, sublabels, list) inside the old structure. Step 4
is split in two PRs. Part A (event-timeline FR-25) is the structure: the overview row moved out of
`rowsWrapper` into its own root-level block above the list and the lanes, with ticks and a label
column as wide as the list; 300 px list with clock-only times (`formatClock`) and the window range;
36 px lanes with colour dots and gridlines; playhead label above the lanes. Part B is the toolbar.
The user kept the app's own colours instead of D's orange accent. Non-obvious: whether the list
shows depends on the 900 px container query AND the toggle, so the overview's label column width
and the body's minimum height are set from JS (`renderOverviewSide()`); a CSS-only
`.event-timeline-has-list` rule applied the minimum height while the list was collapsed and broke
the hover-card flip (TC-99).

## Timeline redesign step 4B: the design toolbar and the end-time popover (2026-12-23)

Part B (event-timeline FR-26) puts the toolbar on one row as in proposal D. The end time (Has End
Time + end date/time) moved into a popover from the "Selected time" chip, as recommended to and
approved by the user: D has no end-time fields, but playback still needs them. The chip's end button
shows "→ HH:mm:ss" while an end is set, since an item click always sets one (FR-7.6) and the user
would otherwise not see it. Prev/next and the list toggle moved from under the row labels into the
toolbar. Fitting one row at ~780 px needed the zoom readout off-screen below 900 px (clipped, not
`display: none`, so TC-85 still reads its text) and tighter presets; between ~900 and ~960 px the
toolbar may wrap to two rows.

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

## Playback times: device wall clock, and three bugs that hid each other (2026-12-23)

Found on a real camera (TNM-C2712TDR, KST, `POSIXTimeZone=STWT-9`) while checking the timeline
against the approved design: the day's timeline ran 09:00–08:59 and list entries disagreed with the
Selected Time they set. Three bugs, each masking the others:

- The Calendar search formatted the device's local digits with a `Z` suffix. It still found the
  right recordings only because `@melchi45/rtsp-over-websocket`'s `buildTimelineUri` strips `T`/`Z`
  from `FromDate`/`ToDate` when `deviceType === "camera"`; the camera reads digits as local time and
  answers with zone-less local strings. A curl query with a real `Z` IS taken as UTC by the camera
  (333 results for `T00:00:00Z ~ T23:59:59Z` vs 807 for the local day). So "fixing" the search to real
  UTC + `Z` breaks it for cameras -- the first attempt here did exactly that.
- `new Date(strSearchStartTime)` parsed that `Z` string as UTC, shifting the timeline extent.
- `formatTick`'s `#use_gmt` test was inverted, and items were parsed in the browser's zone.

All conversions now live in `src/shared-v2/modules/playbackTimeZone.ts` (FR-7.10). Zone-less device
strings are always read in the device offset; tests that care run the browser in UTC (TC-103), since
the dev machine is itself in KST and would hide the bug.

Same session, FR-7.6: a timeline double-click only ever seeked, and only while PLAYING. A session
opened with an end time (every item click sets one) ignores a seek outside that range, so the
double-click "did nothing". It now plays in every state: seek only for an open-ended session,
otherwise stop + play (`restartPlayback()`).

Event list horizontal scrollbar: `.event-timeline-list-item` is a `<button>` with `width: 100%`; the
padding (content-box) and the page's 1px button margin overflowed the list. `box-sizing:
border-box` alone left 2px -- the margin was found only by measuring in TC-105.

## Timeline: matched to the approved design on a real camera, not on the mock (2026-12-23)

PRs #37/#38/#40 implemented proposal D's structure, and every check passed, yet the user found the page
still visibly different -- three times. What had been verified was element presence and layout, at
mock widths (1600/2400), never the real widget (~850 px on a 1736 px window at 125 %) side by side
with the design's own values. The ProposalD source in the design artifact carries exact values (track
heights, colours, tick spacing); FR-27 applies them and was checked by screenshotting the real camera
in Edge Canary after each change until nothing differed but intentional extras (☰ list toggle, the
"+ End"/"→ end" chip, the overview collapse caret, and the 1H...1Y search presets, which search the
last N ending now -- the design's 10M/30M/1H/1D are zoom widths, a different function).

Things that only showed up on the real device:
- At ~850 px the list was collapsed (900 px breakpoint), so the design's main feature was hidden.
- Ticks split the window evenly (`05:59:59`, `12-23 04:47:59`); the design uses round times.
- Rule colours came from the Rule number (Rule12 -> pink); the design colours by event kind.
- Overlapping translucent bars (Normal at 55 % opacity) stack darker; use an opaque color-mix.
- "Rule12" as a lane name is the camera's own `RuleName` (the default), not a lookup failure.

Test fallout worth knowing: the mock's ~150-item timeline is anchored to "now - 20 h", not to the
calendar day the tests click; it only looked in-range because the pre-#40 UTC parse shifted the day
extent by 9 h. TC-6/TC-7 used to click the first overview item (now a 2 px tick) and now runs a 1D
search first. With the playhead parked on a selected event, its 9 px hit area covers that bar; a plain
click passes through to the item underneath (FR-23), so selection still works.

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

## CI-only failure of event-timeline TC-6/TC-7: the mock wrote times in the server's zone (2026-12-23)

`event-timeline.spec.ts` TC-6/TC-7 failed on every CI run checked (from the 1.3.3 release on) and passed on the
developer's KST machine. Cause: since FR-7.10 the page reads a camera's zone-less `StartTime`/`EndTime` in the
*device's* zone (`#timezone`, from the mock's `TimeZoneIndex: 0` = GMT+09:00), but
`tools/mock-sunapi-server/server.js` wrote them in the *server process's* local zone. On a KST machine the
two matched by luck; on CI (UTC) every item was read 9 h early, so the first items landed before the 1D
window and sat under the "Day overview" row header, which intercepted the click until the 30 s timeout.

- Fix: the mock formats timeline times in its own device zone (`MOCK_DEVICE_UTC_OFFSET_MINUTES`, keep it in
  step with `TIMEZONES[DATE_INFO.TimeZoneIndex]`), as a real camera does. No page code changed.
- Reproduce CI's zone locally with `$env:TZ = 'UTC'; npx playwright test` (PowerShell): it reproduced the CI
  failure here (the mock server follows `TZ`). Run the suite under both UTC and the machine's own zone after touching
  anything time-related in the mock or in `playbackTimeZone.ts`.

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

## Event-list double-click: the entry is rebuilt between the two clicks (2026-12-24)

event-timeline FR-28 / window-ui FR-7.6 v3.16 (requested by the user): double-clicking an event-list entry plays
that event. The first click selects the entry, and selecting rebuilds every entry (`renderEventList()`'s key includes
the selection), so the second click hits a new `<button>`. The `dblclick` listener is therefore delegated to
`listScrollEl` (lives for the whole mount) and resolves the item through `listEntryItems`. Don't move it onto the
entries. TC-109 was checked to fail without the change.

## UI translation: page-side tables, English pinned in tests (2026-12-24)

ROADMAP F9 phase 1 (`docs/i18n-component/`). The user first asked for a Language setting with Korean,
then, mid-change, for "the representative languages, at least 16 and at most 25": 20 left-to-right
languages ship. Decisions worth keeping:

- **Not `chrome.i18n`**: it exists only in the extension and can't be switched from the page; the same
  `src/shared-v2/` page ships as the Node.js example page and the GitHub Pages demo. Tables are plain
  TS objects bundled into `window.js`; `Record<MessageKey, string>` makes a missing key a build error.
- **English must stay byte-identical**: the equivalence suite compares English text with the legacy
  page. `en.ts` values were copied from the existing strings, and `initI18n()` rewrites the markup even
  in English so a markup/table mismatch shows up there first.
- **`playwright.config.ts` pins `locale: 'en-US'`**: the default setting is Auto, so on a non-English
  machine (this repo's own developer machine is Korean) every equivalence spec would otherwise compare
  a Korean page with the English legacy page.
- **`data-i18n` only on leaf elements**: `applyTranslations()` sets `textContent`. The automatic-
  discovery label held its checkbox, so its text moved into a `<span>`.
- **Status line kept as functions**: re-calling `setStatus()` on a language change would hide the
  certificate button and re-mark empty fields, so `connectionPanel.ts` stores text/hint closures and
  re-renders only the text.
- **No RTL yet**: Arabic/Hebrew need a mirrored split layout; left for phase 2.
- **18 of the 20 tables are machine-written** (by subagents, from `en.ts`, following `ko.ts`'s choices)
  and need native review; the unit test only checks keys, non-empty values and placeholders.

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

## `vis` -> `vis-network`, `moment` removed from the shipped page (2026-12-25)

ROADMAP M4. `src/shared/` keeps both until M1, so they stay in `package.json`.

- Playback works at fixed UTC offsets only (the device reports an offset, not a zone), so ~40 lines of
  `fixedOffsetTime.ts` replace `moment`. `tests/unit/fixed-offset-time.test.js` holds the two equal; keep it
  as long as `moment` is installed.
- `vis-network/standalone` includes its peer dependencies and injects its CSS. npm 7+ installs the peers
  anyway, which is why `package-lock.json` gained more than one package.

## Other subnet, saved devices, bookmarks (2026-12-25)

ROADMAP F3, F19, F30; window-ui SRS FR-2.12, FR-2.13, FR-7.11.

- **`outsideSubnet` is a yes/no per device, not a message with the PC's addresses**: device results also go
  to external players and to the web demo page, which have no business knowing them.
- **An installed extension needs its files updated together**: an old native host simply sends no
  `outsideSubnet`, and no badge appears.

## Strict types for the Node side and `background.ts` (2026-12-25)

Annotations only. To check a change like this, compile before and after with `tsc --outDir` and diff the
JavaScript: here only two `callback(err)` calls gained an explicit `null`. `tsconfig.extension.json` sets
`alwaysStrict: false` because `strict` would otherwise put `"use strict"` into the service worker, a
behaviour change nobody has tried in a browser. `require()` results are still `any`; messages from the
extension and the settings read from storage stay `any` on purpose (they come from another process) and
are checked where they are used.
