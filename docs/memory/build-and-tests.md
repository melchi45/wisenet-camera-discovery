# Build, tooling, tests, repository

Part of the project memory; the index is [`MEMORY.md`](../../MEMORY.md).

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

## Phantom "modified" files on Windows: `core.filemode` (2026-12-22)

`git status` on the Windows checkout listed `src/chrome-extension/icons/icon-*.png`,
`native-host/install-host.sh` and `native-host/wisenet-udp-host.ts` as modified for days, and they
were carried as "uncommitted user changes". There was no change: the content hashes matched `HEAD`
and `git diff --raw` showed only `100755` → `100644`. The repository stores those five files as
`100755`, Windows has no executable bit, and this clone's `.git/config` had `core.filemode = true`
(likely from a WSL clone, where it is the default). `git config core.filemode false` cleared them.
Check `git diff --raw` before treating a binary or script "change" on Windows as real.

## 1.3.1: rtsp-over-websocket 1.1.20 and the workarounds it retires (2026-12-22)

1.1.20 ships REQ-PLY-149 (issue #6) and REQ-PLY-150 (issue #7). Removed here with the bump: `play()`'s
`startTime` re-assignment (FR-6.9 v3.02) and the calendar popup's Escape `keyup` swallow (FR-7.8.9).
Kept: the STOPPED rule that yields to a newer pick (`playingSession`), which is this page's own logic.
- 1.1.20 was published by running the package's `publish-player.yml` by hand: merging a package PR
  only runs the **beta** workflow; the real publish needs a `v*` tag or a manual dispatch.
- The dependency was bumped with `npm install <pkg>@^1.1.20 --package-lock-only`, which updates
  `package.json`/`package-lock.json` without replacing this machine's `node_modules` symlink to the
  package checkout.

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

## `vis` -> `vis-network`, `moment` removed from the shipped page (2026-12-25)

ROADMAP M4. `src/shared/` keeps both until M1, so they stay in `package.json`.

- Playback works at fixed UTC offsets only (the device reports an offset, not a zone), so ~40 lines of
  `fixedOffsetTime.ts` replace `moment`. `tests/unit/fixed-offset-time.test.js` holds the two equal; keep it
  as long as `moment` is installed.
- `vis-network/standalone` includes its peer dependencies and injects its CSS. npm 7+ installs the peers
  anyway, which is why `package-lock.json` gained more than one package.

## Strict types for the Node side and `background.ts` (2026-12-25)

Annotations only. To check a change like this, compile before and after with `tsc --outDir` and diff the
JavaScript: here only two `callback(err)` calls gained an explicit `null`. `tsconfig.extension.json` sets
`alwaysStrict: false` because `strict` would otherwise put `"use strict"` into the service worker, a
behaviour change nobody has tried in a browser. `require()` results are still `any`; messages from the
extension and the settings read from storage stay `any` on purpose (they come from another process) and
are checked where they are used.

## Extension tests: headless Chromium, real native host (2026-12-25)

`tests/extension/` needs no headed browser and no stub for the native host:

- `channel: 'chromium'` runs the full Chromium in its new headless mode, which loads extensions. The default
  headless shell doesn't, and current Chrome builds ignore `--load-extension`.
- With `--user-data-dir`, Chromium on Linux looks for the native messaging manifest in
  `<profile>/NativeMessagingHosts/`, not under `$HOME`, so the test copies the installed one there.
- The host's broadcast comes back to the same PC, so a UDP socket on 7701 can play the camera. Real cameras
  on the network may answer too: don't assert device counts.
- `http://my.localhost` is in the manifest's `externally_connectable` but not in `background.ts`'s
  `WEB_DISCOVERY_ORIGINS`: the port opens and is then disconnected.

## The release workflow must run the unit tests before the build (2026-12-25)

`npm run test:unit` starts with a Node-only build, which writes `dist/nodejs/` again with the legacy
`src/shared/` page and without the `src/shared-v2/` overlay. `release.yml` built first and tested after,
so the published npm package had the old page; the extension zip was not affected. Now it tests first.
After a local `test:unit`, run `npm run build` again before using `dist/nodejs/`.

## The original page was removed; the page is built once (2026-12-26)

ROADMAP M1. `src/shared/` was the baseline of the comparison tests and was still built first, with the
shipped page copied over it. That order caused the npm package bug above, so there is no overlay any more:
`buildWebPage()` fills `dist/shared-v2-preview/`, and the outputs get a copy of that folder.

- `moment` is a devDependency only for `tests/unit/fixed-offset-time.test.js`. It also comes in with the
  player package, which uses `moment-timezone`.
- A comparison test passes when both pages are equally wrong: TC-21 compared two missing values.
  Give a check a fixed value.

## ESLint: which rules, and why these are off (2026-12-26)

ROADMAP M5. `npm run lint` runs the `eslint` and `typescript-eslint` recommended rules, plus three that need
type information (`no-floating-promises`, `no-misused-promises`, `await-thenable`). No formatter: a
reformat would touch every file and hide the history of each line.

- Off on purpose: `no-explicit-any` (SUNAPI responses and the player element have no types),
  `no-require-imports` (scripts and tests are CommonJS), `no-var` (`socket.ts` creates page globals with it).
- `void` before a promise means "not waited for on purpose", as with the `chrome.storage` writes in
  `background.ts`. Do not add it only to silence the rule.
- The first run found no bugs, only unused code.
- A new `.ts` file under `src/` that no `tsconfig` includes fails the lint with a parsing error.

## CLAUDE.md keeps the rules, docs/ keeps the explanations (2026-12-27)

ROADMAP M3. `CLAUDE.md` went from 25 KB to about 9 KB. The explanations moved word for word to
`docs/page-notes.md` and `docs/environment-gotchas.md`. What stays is what does harm when it is not known
in time: the "Never" list and one line per environment problem. The old memory entries all stay, because
only the index is read by default.

## A release can be published on github.com (2026-12-28)

Publishing a release there creates the tag, and the tag starts `release.yml`. Its last step ran
`gh release create`, which fails when the release exists, after the npm package was already published. It now
uploads to an existing release and creates one only when there is none.

## A callback that the bundler took out (2027-01-01)

The MCP client never got an answer in the built extension, while its unit test passed. `hostTransport.ts` made an object with `onLine: () => {}`, gave it to a promise with `resolve(transport)`, and the client put its own function there. Rollup did not see that assignment, took
the field for an empty function and removed the call `transport.onLine(line)` from the bundle. The unit test bundles with esbuild, which doesn't do this.

So a listener is handed over with a method (`listen({ onLine, onEnd })`) and kept in a variable, not put into a field that starts as an empty function. When something works in a unit test and not in the page, look at the code in `dist/`.
