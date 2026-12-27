---
name: window-ui
description: Consult and update docs/window-ui/ (MRD/PRD/SRS/DESIGN/TC) whenever reading or changing src/shared-v2/ (window.html, window.ts, modules/*.ts). Use before modifying any of these to learn the spec it follows; use after to keep docs/window-ui/ in sync and verify the build (build:shared-v2[:dev]) still works.
---

# `src/shared-v2/` — the web page, spec-driven — read before, update after

`src/shared-v2/window.html`/`window.ts`/`modules/*.ts` is the page both the extension and the Node
example server ship, built from a full spec — see [`docs/window-ui/`](../../../docs/window-ui/) (start at
`DESIGN.md`'s "`src/shared-v2/` module structure" section, and `MRD.md`/`PRD.md`/`SRS.md`/`TC.md` for the
rest of the set). It replaced an original page, `src/shared/`, removed on 2026-12-26; the docs still explain
some behaviour by comparing with it (`git show v1.3.5:src/shared/window.ts`).

`socket.ts`, the native host clients and three CSS files are in `src/common/`: see the
[`shared-window`](../shared-window/SKILL.md) skill.

## Before touching `src/shared-v2/`

Read the part's section in [`docs/page-notes.md`](../../../docs/page-notes.md), then `docs/window-ui/DESIGN.md`,
in particular:

- "Deviations from legacy behavior" — where the page behaves differently from the original on purpose, and
  why. Don't "fix" one of these back; `tests/window-ui-equivalence/` asserts them.
- The relevant `FR-*` section of `docs/window-ui/SRS.md` for the area being changed.
- If the change touches the Playback Calendar/Event Timeline specifically, also read
  [`docs/calendar-component/`](../../../docs/calendar-component/) and/or
  [`docs/event-timeline-component/`](../../../docs/event-timeline-component/) — those components'
  own MRD/PRD/SRS/DESIGN/TC sets are the source of truth for their internals, not just
  `docs/window-ui/DESIGN.md`'s summary of them.
- `IS_EXTENSION`-guarding (`device.ts`/`discovery.ts`/`playerEvents.ts`/`toolbar.ts` all branch on
  it) is needed for every `chrome.*` use — an unguarded `chrome.*` reference throws outside the extension.

## Building for browser debugging

`src/shared-v2/vite.config.ts` sets `build.sourcemap: true` unconditionally, so both
`npm run build:shared-v2` and `npm run build:shared-v2:dev` emit a `window.js.map` — the browser
DevTools Sources panel shows the original `src/shared-v2/modules/*.ts` files (not the bundled
`window.js`) either way; set a breakpoint or a right-click **Add logpoint** directly on the
`.ts` source line. `build:shared-v2:dev` additionally passes `--mode development` through to Vite,
which the config reads to skip minification (`minify: mode !== 'development'`) for fully readable
non-mapped-back output — same pattern as the `@melchi45/rtsp-over-websocket` package's own
`build:player`/`build:player:dev` (see that package's `MEMORY.md`). Neither script changes
`IS_EXTENSION`/runtime behavior, only build-time minification.

If debugging into `@melchi45/rtsp-over-websocket` itself (e.g. `<rtsp-over-websocket>`'s own
`timestamp` event or `RTSPOverWebSocket.ts` internals, not just this repo's own
`playerEvents.ts`/`playback.ts` listeners) — that package's own sourcemaps only resolve if its
locally-built `dist/` (with `sourcemap: true`) is what's actually installed. A plain
`npm install`-from-registry copy may predate that package's own sourcemap support; see that
repo's `README.md`/`CLAUDE.md` "Build & run" for its own `build:player`/`build:player:dev`, and
this repo's own `package.json` `dependencies` entry for whether it's currently pointed at a local
checkout (`file:...`) or the published registry version.

## After changing `src/shared-v2/`

**Do this for every change that touches these files, not just the first one in a session** — same
"every edit, not just the first" rule `shared-window`'s equivalent note states. Do not report a
`src/shared-v2/` change as finished until this list is done for *that* change:

- Update the matching section of `docs/window-ui/DESIGN.md` (and `SRS.md`/`TC.md` if requirements
  or test cases changed) in the same change, including its History table (see `DESIGN.md`'s own
  header for the Version/Date/Author/Description row format used there).
- If the change touched the Playback Calendar/Event Timeline, also keep
  `docs/calendar-component/`/`docs/event-timeline-component/` in sync, not just
  `docs/window-ui/DESIGN.md`'s summary of them.
- Run `npm run build` and verify the result. `npm run build:shared-v2`/`build:shared-v2:dev` rebuild only
  the page and copy it into the outputs that already exist, for quick iteration.
- If `tests/window-ui-equivalence/` covers the changed area, re-run it (`npm run test:equivalence`, needs
  `npm run build` first).
- If the change is a non-obvious decision worth preserving beyond the spec docs (a redesign, a
  real bug fix with a root cause, a naming/scope call), add an entry to the matching
  `docs/memory/<area>.md` and its heading to the index in root `MEMORY.md`.
