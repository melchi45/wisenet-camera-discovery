# DESIGN — Log Archive Component

| | |
|---|---|
| Title | Log Archive Component — Design Document |
| Abstract | Why a shared directory instead of one file per panel, the buffering/flush/rotation state machine, collision-safe file naming, and full-history search's cost trade-off. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial DESIGN. |

## Why one shared directory, not one file per panel

The first version (before rotation was requested) used `showSaveFilePicker()` — one file, one
picker call, per panel. Once rotation came up, that design couldn't work: a lone
`FileSystemFileHandle` has no way to create a sibling file — there's no `move()`/create-adjacent-file
operation available from a bare file handle in this codebase's installed TypeScript version, and even
where the browser API does support renaming a handle in place, it still can't conjure a *second*,
independent handle for a fresh "current" file without another user-gesture-gated picker call, which
would silently stop archiving mid-session until the user manually reconnects. A directory handle
(`showDirectoryPicker()`) solves this cleanly: once granted, `getFileHandle(name, {create:true})`
creates as many files as needed with no further prompts — genuine, silent rotation. Bundling all four
panels into ONE shared directory (rather than one directory pick per panel) was a deliberate,
explicitly-requested UX simplification: connecting from any single panel's button connects all four
(`directoryConnectListeners`, DESIGN below), rather than four separate picker dialogs.

## The buffer → flush → rotate state machine

`appendToArchive(targetId, text)` only ever appends to an in-memory `ArchiveEntry.buffer` — never
touches disk directly. Two independent triggers flush it:

- **Size**: `entry.buffer.length >= FLUSH_THRESHOLD_CHARS` (32,000) flushes immediately.
- **Idle**: a `setTimeout` (`FLUSH_INTERVAL_MS`, 3000ms) flushes whatever's accumulated once appends
  stop for a moment, so a quiet panel's content still reaches disk in a bounded time rather than
  waiting indefinitely for the next 32KB.

Both funnel through `scheduleFlush()`, which chains onto `entry.flushing` — a running promise every
caller (another `appendToArchive()`, or `searchArchive()`'s own pre-search flush) awaits/extends
rather than racing, so two writable streams are never opened against the same handle concurrently
(the File System Access API doesn't allow that).

`flush()` itself decides whether to rotate *before* writing: if `entry.writtenLength > 0` (the
current file has already received at least one write) AND the incoming chunk would push it past the
configured threshold, `rotate()` runs first — swap `entry.currentHandle`/`currentFileName` to a new
file, reset `writtenLength` to 0, THEN write the chunk (into the new file, never split across the old
and new one). The `writtenLength > 0` guard specifically handles a single oversized first write (a
huge initial chunk, larger than the whole threshold, arriving before the file has ever been written
to) — without it, a brand-new 0-byte file would immediately "rotate" to ANOTHER brand-new 0-byte
file before ever receiving that first chunk, achieving nothing.

## Collision-safe file naming

Since there's no cross-reload memory of which index a target last used (PRD.md's Non-Goals),
`findNextAvailableFileName()` doesn't assume `<targetId>.1.log` is free — it probes
`getFileHandle(name)` (no `create`) upward from the given starting index until one throws (doesn't
exist), and only then creates that one. This costs a few extra round trips (cheap, and only at
connect-time and each rotation, both infrequent relative to normal appends), in exchange for never
silently overwriting/interleaving into a file left over from an earlier session against the same
folder.

## Full-history search's real cost, accepted knowingly

`searchArchive()` reads every file a target has rotated through (`rotatedFileNames` plus the current
one) fully into memory, one at a time, to test each line against the query — worst case (default
settings: 20 retained files × 10MB) up to ~200MB read *transiently* during one search call, released
immediately after. This was a deliberate, explicitly-confirmed trade-off (`AskUserQuestion`, "search
the entire archived history" over "live window only") — meaningfully different from the original bug
this whole feature responds to (a *permanently retained*, ever-growing single string, PRD.md) since
this memory is held only for the duration of one search and never accumulates across searches.
`rotatedFileNames` is tracked in memory as files are created, rather than re-enumerating the
directory on each search — this repo's installed TypeScript has no typed async-iteration method for
`FileSystemDirectoryHandle` anyway, and the in-memory list is both simpler and cheaper.

## Regex safety

Same reasoning as `textarea-search.ts`'s own: `new RegExp(query, ...)` compiled directly from user
input is the same trust boundary as any client-side search box (only ever run against this browser's
own file reads, in this page's own JS engine, never sent anywhere or `eval`'d) — the existing
try/catch (`buildRegex()`) turns a malformed pattern into a visible error rather than an uncaught
exception, same as the live search.

## Components (Files)

- `src/component/log-archive/log-archive.ts` — `mountLogArchive()`, `appendToArchive()`, types,
  `LogArchiveController`. Ambient `declare function showDirectoryPicker(...)` (not in this repo's
  installed TypeScript's `lib.dom.d.ts` yet, though `FileSystemDirectoryHandle`/
  `FileSystemFileHandle`/`FileSystemWritableFileStream` already are).
- `src/component/log-archive/log-archive.css` — button/status styling.
- `src/shared-v2/window.html` — the four `<div id="..._archive">` mount points (one per log panel,
  right after each `..._search` container), the header (`#app_header`/`#settings_button`), and the
  new `#settings_modal` (see `../settings-dashboard-component/`) all landed in the same change.
- `src/shared-v2/modules/debugPanels.ts` — the four `mountLogArchive()` calls, each passed into the
  matching `mountTextareaSearch()` call's new `onSearchArchive` option.
- `src/shared-v2/modules/helpers.ts`'s `appendLogPanelLine()` — hands the trimmed-off head to
  `appendToArchive()` instead of discarding it (see `../textarea-search-component/DESIGN.md`'s
  matching entry for that file).
- `scripts/build.js` — `buildSharedV2()` copies `log-archive.css` into `dist/shared-v2-preview/css/`,
  and its final overwrite loop propagates it into `dist/chrome-extension/`/
  `dist/nodejs/examples/public/`'s `css/` — same pattern as `textarea-search.css`.
