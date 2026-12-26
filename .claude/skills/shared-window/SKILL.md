---
name: shared-window
description: Consult and update docs/architecture.md whenever reading or changing src/common/ (socket.ts, native host clients, shared CSS), scripts/build.js's web page assembly, or src/nodejs/examples/server.ts's discovery/settings pieces. Use before modifying any of these to learn the extension-vs-nodejs transport split (IS_EXTENSION); use after to keep docs/architecture.md in sync and verify BOTH dist/chrome-extension/ and dist/nodejs/examples/public/ still build and work.
---

# `src/common/` and the two consumers — read before, update after

One web page (`src/shared-v2/` with `src/common/`) serves **both** the Chrome extension
(`dist/chrome-extension/`) and the nodejs package's example server
(`dist/nodejs/examples/public/`) — one build, copied into both outputs by `scripts/build.js`. See
[`docs/architecture.md`](../../../docs/architecture.md) for the full design: the `socket.ts` transport
abstraction (`IS_EXTENSION`: native messaging host vs WebSocket), and how `examples/server.ts` mirrors
`background.ts`'s persistent-discovery role.

Changes to the page itself (`src/shared-v2/`) follow the [`window-ui`](../window-ui/SKILL.md) skill.

## Before touching `src/common/` or `examples/server.ts`'s discovery/settings code

Read `docs/architecture.md` first. The two consumers differ in ways that are easy to break by
only testing one side:

- Anything that reads `chrome.*` directly must be `IS_EXTENSION`-guarded — an unguarded `chrome.*` reference throws outside the
  extension, and if it's at module top level (not inside a function), that throw can silently
  abort the rest of the script's setup. See `MEMORY.md`'s `#broadcast`/`#usegmttime` entry for
  exactly this failure class, found the hard way once already.
- Anything relying on a function/variable becoming a `window.*` global just by being declared at
  top level (classic-script leakage) stops working once Vite's IIFE bundling wraps it — see
  `MEMORY.md`'s Vite `this`-binding entry.
- `socket.ts`'s two transports (`chrome.runtime.connectNative` vs `WebSocket`) must keep
  producing the same message shape (`{type: 'device'|'listening'|'sent'|'error'|'parseError'|
  'done', ...}`) into the same `onHostMessage()`/`onDevice()`/`displayResult()` pipeline — don't
  special-case one transport's device shape without checking the other still matches.

- If the change touches SUNAPI client selection (`initSunapiManager()`, `getSunapiManager()`,
  or anything under `src/common/scripts/nativeSunapiClient.ts`), also read
  `docs/native-https-proxy/` (PRD/MRD/SRS/DESIGN/TC) first — that's the source of truth for the
  "Bypass Untrusted Certificate (Native Host)" feature's `SunapiClientLike`/`attach()` contract,
  not just `docs/architecture.md`'s brief pointer to it.
- If the change touches the discovery result Group by/topology behavior
  (`renderDiscoveryTopology()`, `#discovery_view_type`/`#discovery_topology_group_by`, or the
  search-box filtering / `vis.Network` interaction handling that feeds it), also read
  `docs/star-topology/` (PRD/MRD/SRS/DESIGN/TC) first — that's the source of truth for the
  per-type grouping-key/hub-label rules and, in `DESIGN.md`'s "Interaction stability" section, why
  the `vis.Network` instance is destroyed and reconstructed on every render rather than reused —
  not just `docs/architecture.md`'s brief pointer to it.

## After changing `src/common/` or `examples/server.ts`

**Do this for every change that touches these files, not just the first one in a session** — a
long back-and-forth that makes five separate edits needs this checklist five times, once per edit, not once at the start. Re-reading this file
before the *first* edit and then treating the rest of the conversation as "already covered" is
the actual failure mode this note exists to head off — it has happened before. Do not report a
change as finished until this list is done for *that* change:

- Update the matching section of `docs/architecture.md` in the same change (data flow, the
  transport table, or the `/settings`/known-devices design, whichever changed) — including
  something as small as a new file under `scripts/`/`css/` added to support the change (add it to
  the file-tree listing near the top of that doc, don't just leave it undocumented because the
  change "was really about" something else).
- If the change touched the native-proxy SUNAPI client selection noted above, also keep
  `docs/native-https-proxy/` in sync (its `DESIGN.md`/`SRS.md` in particular) — don't let
  `docs/architecture.md`'s one-paragraph summary drift from that folder's fuller spec.
- If the change touched the Group by/topology behavior noted above, likewise keep
  `docs/star-topology/` in sync (its `SRS.md`/`DESIGN.md` in particular).
- `src/component/*` (reusable UI components the page imports by relative path) each have their own
  MRD/PRD/SRS/DESIGN/TC set under `docs/<name>-component/`: keep it in sync when the component's
  `.ts`/`.css` changes. A new component gets its own set, and its CSS goes into `COMPONENT_CSS` in
  `scripts/build.js`.
- Run `npm run build` and verify both outputs, since a change here always touches both.
- If the change is a non-obvious decision worth preserving beyond just the architecture doc (a
  redesign, a real bug fix with a root cause, a naming/scope call), add an entry to the
  matching `docs/memory/<area>.md` and its heading to the index in root `MEMORY.md`.
