# PRD — Log Archive Component

| | |
|---|---|
| Title | Log Archive Component — Product Requirements Document (PRD) |
| Abstract | Problem, goals, non-goals, users, and success criteria for `src/component/log-archive/`'s `mountLogArchive()`. |
| Status | Implemented |
| Component | `src/component/log-archive/` — used from `src/shared-v2/` (`window.html`/`modules/debugPanels.ts`) only |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [MRD](MRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) · [../textarea-search-component/](../textarea-search-component/) · [../settings-dashboard-component/](../settings-dashboard-component/) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial PRD. |
| 1.1 | 2026-12-16 | Youngho Kim | FR-12.10 in `docs/window-ui/` (`src/shared-v2/`): every `#result` line, `socket.ts`'s included, now goes through `appendLogPanelLine()`, so Discovery's search stays in sync and its lines are archived on append. The `#result` gaps below are closed for `src/shared-v2/`; left in place as history. |

## Problem

`LOG_PANEL_MAX_CHARS` silently discards a log panel's oldest content once exceeded — necessary to
avoid a real, previously-reported memory leak, but a genuine loss of history for anyone running the
page for a long session (see [MRD.md](MRD.md)).

## Goals

- Content that would otherwise be trimmed away is instead written to a real file on disk.
- No single file grows unbounded — rotates at a configurable size threshold.
- Disk usage per panel stays bounded via retention (delete the oldest rotated-out files beyond a
  configurable count).
- The entire archived history (every file a target has rotated through) is searchable, not just the
  live window — via `textarea-search.ts`'s existing search bar (`onSearchArchive`), not a separate UI.
- One folder, picked once, covers all four panels (Debug Information/Discovery/RTSP/ONVIF
  Information).
- Rotation threshold/retention count are user-configurable at runtime (`../settings-dashboard-component/`),
  no rebuild needed.
- Works identically in both dist targets (the Chrome extension and the nodejs example server).

## Non-Goals

- **No cross-reload persistence.** The folder connection is session-only — see [MRD.md](MRD.md).
- **No general-purpose file browser/viewer** — search results are a plain list of matching lines,
  not a way to open/page through an archived file's full contents in the UI.
- **No automatic archiving without the user opting in.** The "💾 Save to file" button must be
  clicked at least once; nothing writes to disk before that.
- **Discovery's `#result` archive can go stale against newly-arrived content.** `socket.ts`
  (`displayResult()`/`logStatus()`) is reused unmodified from `src/shared/` and isn't wired to
  `notifyContentChanged()`/`appendToArchive()` — same asymmetry `../textarea-search-component/`
  already documents for that panel. *(Closed in `src/shared-v2/` by `docs/window-ui/` FR-12.10, v1.1.)*
- **Not applied to `src/shared/`.** `src/shared-v2/`-only, consistent with every other feature added
  to this reimplementation.

## Users

Anyone using the Control page's log panels for extended troubleshooting sessions — someone who wants
a full record of what happened over hours/a day without either running out of memory or losing the
earlier history to the existing trim-and-discard cap.

## User Story

> As a user who leaves the Control page open for a long session, I want the log panels' full history
> preserved to disk instead of silently discarded, without the page's memory usage growing
> unbounded, and I want to be able to search that entire history later, not just whatever's still
> visible in the panel.

## Success Criteria

- Clicking any panel's "💾 Save to file" button prompts a folder picker once; all four panels show
  `Connected: <folder>/` afterward, without clicking the other three.
- Content trimmed off any connected panel lands in that panel's current `<targetId>.<N>.log` file
  inside the chosen folder.
- Once a target's current file would exceed the configured threshold, a new file is created and
  becomes current; rotated-out files beyond the configured retention count are deleted.
- Searching (on commit — Enter/Search button/Next/Prev, not on every keystroke) returns matching
  lines from every file the target has ever rotated through, not just the live window.
- Changing the rotation threshold/retention count in the Settings Dashboard takes effect on the very
  next rotation, no reload needed.
- `npm run build` succeeds; `dist/chrome-extension/`/`dist/nodejs/`'s shipped `window.html`/
  `window.js`/`css/log-archive.css` all reflect the change (`build:shared-v2` overwrite step).
