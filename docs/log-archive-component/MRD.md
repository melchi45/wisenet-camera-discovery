# MRD — Log Archive Component

| | |
|---|---|
| Title | Log Archive Component — Market Requirements Document (MRD) |
| Abstract | Why the log panels needed disk-backed archiving with rotation, and why the File System Access API over IndexedDB. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) · [../textarea-search-component/](../textarea-search-component/) · [../settings-dashboard-component/](../settings-dashboard-component/) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial MRD. |

## Market context

`helpers.ts`'s `LOG_PANEL_MAX_CHARS` (100,000 characters) caps each log panel's `<textarea>`,
silently dropping the oldest lines once exceeded — a real fix for a real, previously-reported ~9GB
memory leak (`MEMORY.md`). The user wants to leave the page running for a full day (continuous
ONVIF metadata streaming in particular) without either problem recurring: memory must stay bounded,
but history should no longer be silently thrown away, and should be searchable in full, not just
whatever's still in the live window.

## Alternatives considered

| Approach | Why it was or wasn't chosen |
|---|---|
| **Just remove the cap** | Directly reopens the exact 9GB leak this cap was added to fix — rejected. |
| **Raise the cap to a larger fixed number** | Still eventually hits the same problem at a bigger scale; doesn't solve "leave it running for a day," just delays it. |
| **IndexedDB** | Fully automatic (no permission-dialog friction), but not a real file the user can tail/open outside the browser. |
| **File System Access API, single file per panel** | Considered first, then revised once rotation was requested — a lone `FileSystemFileHandle` (from `showSaveFilePicker()`) can't spawn sibling files on its own, so genuine rotation needs a directory. |
| **File System Access API, one shared folder (chosen)** | `showDirectoryPicker()`, picked once, covers all four panels — each writes its own `<targetId>.<N>.log` inside it and can freely create new files (rotation) without prompting again. Verified (Chrome for Developers docs, Chromium issue 40240444) to work from this extension's `window.html`: the one documented restriction (`showDirectoryPicker()` failing) is specific to extension **popups**, not applicable since `window.html` is opened via `chrome.windows.create()` (a real window) — see `background.ts`. |

## Why rotation, and why size-based

Requested as a direct follow-up once the "remove the cap" question came up: a single ever-growing
file isn't practical to open/search either. Rotating at a fixed size (10MB default, user-configurable
— see `../settings-dashboard-component/`) keeps any one file a manageable size while the *archive as
a whole* stays effectively unbounded, with retention (keep the most recent N rotated-out files,
auto-deleting older ones) as the actual memory/disk safety net for a genuine day-long session.

## Why full-history search, and its cost

Confirmed via `AskUserQuestion` as the deliberately larger/harder option over "search only the live
window." Cost accepted knowingly: a search reads every file a target has rotated through into memory
*transiently* (released once the search completes) — bounded by `maxRotatedFiles × rotateThresholdMB`
(the default 20×10MB ⇒ up to ~200MB per panel, worst case), not the original bug's permanently-
retained, never-released giant string. See DESIGN.md for the full reasoning.

## No cross-reload persistence (user-confirmed scope decision)

The folder connection is session-only — closing and reopening `window.html` needs the button clicked
again. A deliberate v1 simplification: the primary "leave it running for a day" use case doesn't
reload the page at all, so this doesn't block the actual goal, and persisting a
`FileSystemDirectoryHandle` across reloads (`IndexedDB` storage + re-requesting permission) is real
additional complexity left for a possible follow-up.
