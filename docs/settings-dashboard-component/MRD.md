# MRD — Settings Dashboard Component

| | |
|---|---|
| Title | Settings Dashboard Component — Market Requirements Document (MRD) |
| Abstract | Why the log archive's rotation settings needed a real runtime settings surface, and why not `manifest.json`/`.env`. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) · [../log-archive-component/](../log-archive-component/) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial MRD. |
| 1.1 | 2026-09-16 | Youngho Kim | A real bug reported with a screenshot: `#app_header` overflowed `body`'s fixed 100% height by its own rendered height, silently clipped (not scrolled) by `window.css`'s `overflow: hidden` on `html`/`body`, permanently hiding the bottom of `#control-panel`. Being a plain sibling of `#container` (the original design decision this doc records) turned out to be necessary but not sufficient — `body` also needed to become a column flex container so the header's height is genuinely budgeted out of the fixed viewport height, not just structurally separate from `#container`'s own flex math. See SRS.md FR-6/DESIGN.md/`MEMORY.md`. |

## Market context

`../log-archive-component/`'s rotation threshold and retention count needed to be user-tunable —
the user explicitly asked for `manifest.json`/`.env` first, both of which turned out not to fit this
codebase's architecture (see "Alternatives considered"). A real, reachable settings UI was needed
instead.

## Alternatives considered

| Approach | Why it was or wasn't chosen |
|---|---|
| **`.env`** (requested first) | Only reaches `dist/nodejs/`'s example *server process* (`loadEnv.ts`/`process.env`) — invisible to browser-side `window.js` entirely, and to the Chrome extension entirely (no server process exists there at all). Ruled out. |
| **`manifest.json`** (requested first) | Extension-only (no nodejs-target equivalent); even reading custom keys via `chrome.runtime.getManifest()` would still just be a *build-time* constant, no real runtime configurability without editing the file and rebuilding — no actual improvement over the named constants already in `log-archive.ts`. Ruled out. |
| **A left-panel "Log" section, always visible, inside `#video-panel`** (requested, then reconsidered) | `dynamicLayout.ts`'s own comments confirm `#video-panel`'s size is deliberately locked to exactly the video element's own dimensions — a previously real, user-reported gap/overflow bug fixed by that exact constraint. Adding a new section there risks reintroducing it. Confirmed via `AskUserQuestion`: **not** pursued. |
| **A header + gear icon opening a Settings Dashboard modal** (chosen) | A plain `<header>` sits outside `#container`'s own flex layout entirely, so it can't affect `#video-panel`/`#control-panel` sizing at all — no layout risk. `localStorage`-backed, so it works identically in both dist targets without `IS_EXTENSION` branching. |

## Why a dedicated modal, not `window.popup()`

`modals.ts`'s existing `window.popup(message)` takes a raw HTML string and does
`.innerHTML = message` — fine for the static alert-style messages it's used for elsewhere in this
codebase, but not suited to mounting real, live-listening `<input>` elements. The Settings Dashboard
is its own modal instance (`#settings_modal`), reusing `modal.css`'s existing `.modal-popup`/
`.modal-content-popup`/`.close-popup` classes for visual consistency, not `#myModal` itself.

## Why one general store, not a log-archive-specific one

Only one setting group exists today (log archive rotation/retention), but the store
(`getLogArchiveSettings()`/`setLogArchiveSettings()`/`onLogArchiveSettingsChanged()`) and the modal
are named/structured generally ("Settings Dashboard," not "Log Archive Settings Modal") so a later,
unrelated setting could reuse the same surface rather than each feature inventing its own modal.
Not over-built for that future, though: there's no plugin/registration system, just a plain function
call per setting group, added when (if) a second one actually shows up.
