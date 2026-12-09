# PRD — Settings Dashboard Component

| | |
|---|---|
| Title | Settings Dashboard Component — Product Requirements Document (PRD) |
| Abstract | Problem, goals, non-goals, users, and success criteria for `src/component/settings-dashboard/`. |
| Status | Implemented |
| Component | `src/component/settings-dashboard/` — used from `src/shared-v2/` (`window.html`/`modules/debugPanels.ts`) only |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [MRD](MRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) · [../log-archive-component/](../log-archive-component/) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial PRD. |
| 1.1 | 2026-09-16 | Youngho Kim | A real bug reported with a screenshot: the new header overflowed `body`'s fixed height and silently clipped the bottom of `#control-panel`. Fixed (`body` is now a column flex container); Goal revised accordingly. See SRS.md FR-6/DESIGN.md/`MEMORY.md`. |

## Problem

`../log-archive-component/`'s rotation threshold/retention count needed to be user-configurable at
runtime, and neither `manifest.json` nor `.env` (both requested first) actually reach the browser-
side code in a way that's both runtime-editable and works in both dist targets (see [MRD.md](MRD.md)).

## Goals

- A page header with a settings (⚙️) button, opening a Settings Dashboard modal.
- The modal contains the log archive's rotation threshold (MB) and retention count (files) as two
  number inputs, pre-filled from whatever's currently stored.
- Changes save immediately (no separate Save button) and take effect on the log archive's very next
  rotation — no reload needed.
- Works identically in the Chrome extension and the nodejs example server.
- The header itself never affects `#video-panel`/`#control-panel`'s existing dynamic split-layout
  sizing, and its own height is correctly budgeted out of the viewport so it never causes
  `#control-panel` to overflow/get clipped (SRS.md FR-6).

## Non-Goals

- **Not a general settings framework with registration/plugin machinery** — one store, one form,
  called directly; see [MRD.md](MRD.md)'s "Why one general store, not a log-archive-specific one."
- **No settings beyond log archive rotation/retention today** — nothing else in this codebase has
  asked for a runtime-configurable setting yet.
- **Not duplicated as an always-visible left-panel section** — considered and explicitly rejected,
  see [MRD.md](MRD.md).
- **Not applied to `src/shared/`.** `src/shared-v2/`-only.

## Users

Anyone using `../log-archive-component/`'s "Save to file" archiving who wants to tune how large a
single log file gets before rotating, or how much rotated-out history to keep on disk, without
editing source and rebuilding.

## User Story

> As a user archiving log panels to disk for a long session, I want to control how big each file
> gets before it rotates and how many old files stick around, and I want to change my mind about
> those numbers later without restarting the page.

## Success Criteria

- Clicking the header's gear button opens the modal; clicking its close button (or the existing
  `.close-popup` convention) closes it.
- The two number inputs show 10 / 20 (the defaults) on a fresh profile with nothing saved yet.
- Changing either value writes it to `localStorage` immediately (verifiable by reading the storage
  key directly) — no explicit Save action needed.
- `../log-archive-component/`'s next rotation after a settings change uses the new values.
- `npm run build` succeeds; `dist/chrome-extension/`/`dist/nodejs/`'s shipped `window.html`/
  `window.js`/`css/settings-dashboard.css` all reflect the change (`build:shared-v2` overwrite step).
