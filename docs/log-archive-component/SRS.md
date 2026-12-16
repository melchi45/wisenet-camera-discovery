# SRS — Log Archive Component

| | |
|---|---|
| Title | Log Archive Component — Software Requirements Specification (SRS) |
| Abstract | Functional and non-functional requirements for `mountLogArchive()`. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial SRS. |
| 1.1 | 2026-09-17 | Youngho Kim | Added FR-5.1: content is handed to `appendToArchive()` on APPEND rather than on trim, a consequence of the log-panel memory redesign (`../textarea-search-component/` FR-31/FR-32) removing the full-buffer read that trimming used to depend on. The archive now holds recent content too — an improvement — at the cost of faster file growth (still bounded by FR-6/FR-7) and of archive search results overlapping live matches, which the search bar now de-duplicates. |
| 1.2 | 2026-12-16 | Youngho Kim | FR-12.10 in `docs/window-ui/` (`src/shared-v2/`): every `#result` line, `socket.ts`'s included, now goes through `appendLogPanelLine()`, so Discovery's search stays in sync and its lines are archived on append. The `#result` gaps below are closed for `src/shared-v2/`; left in place as history. |

## Interface

```ts
export interface MountLogArchiveOptions {
  containerId: string;   // id of an existing, normally-empty wrapper element
  targetId: string;      // id of the panel's <textarea>; also the file-name prefix
}

export interface ArchiveSearchResult {
  lines: string[];
  truncated: boolean;
  error: string | null;
}

export interface LogArchiveController {
  isConnected(): boolean;
  searchArchive(query: string, useRegex: boolean, caseSensitive: boolean): Promise<ArchiveSearchResult>;
}

export function mountLogArchive(config: MountLogArchiveOptions): LogArchiveController;

/** No-op for any targetId with no connected archive. */
export function appendToArchive(targetId: string, text: string): void;
```

## Functional requirements

- **FR-1 (feature detection)**: `mountLogArchive()` renders nothing (no button/status) and every
  exported function is a no-op for that target on any browser without `window.showDirectoryPicker`.
- **FR-2 (one shared folder)**: the first successful `showDirectoryPicker()` call, from ANY panel's
  button, is reused by all four — the other three panels open their own file inside it and update
  their own status text reactively, without their own button being clicked.
- **FR-3 (cancel is not an error)**: an `AbortError` from a cancelled picker leaves the button/status
  unchanged (still "Not connected") — no error surfaced.
- **FR-4 (file naming, collision-safe)**: each target's current file is `<targetId>.<N>.log`. On
  first connecting (or rotating), `N` is the first index whose file does NOT already exist in the
  folder — never assumes `N=1` is free, so reconnecting to a folder used in an earlier session (this
  component has no cross-session memory of what it last used) can't silently overwrite an old file.
- **FR-5 (append-only writes)**: `appendToArchive(targetId, text)` buffers `text` in memory, flushed
  to disk (`createWritable({keepExistingData:true})` + `seek(writtenLength)` + `write` + `close`)
  once the buffer crosses ~32,000 characters or after ~3 seconds of no further appends, whichever
  comes first — never a full open/write/close cycle per call (too slow for a busy panel appending
  once per video frame).
- **FR-5.1 (what gets archived, and when)**: `helpers.ts`'s `appendLogPanelLine()` calls this with
  **each line as it arrives**, not with the block it later trims away. Changed as part of the
  log-panel memory redesign (`../textarea-search-component/` FR-31/FR-32): trimming is now computed
  from numeric line accounting and never reads the panel's value back, so there is no trimmed-off
  text to hand over at trim time. Two consequences: the archive now holds the complete history
  *including what is still on screen* (previously it only ever received what had already scrolled
  past the panel's ceiling, so recent content was absent from the file), and archive files
  therefore grow at the full incoming rate — bounded as before by FR-6/FR-7's rotation and
  retention (default 10MB × 20 files per panel). `#result` is the one exception: `socket.ts` writes
  it directly with no append-time hook here, so its trimmed content is not archived at all.
  *(v1.2: closed in `src/shared-v2/` by `docs/window-ui/` FR-12.10 — `#result` lines are archived
  on append like the other panels.)*
- **FR-6 (rotation)**: once a target's current file would exceed the configured threshold (default
  10MB, `../settings-dashboard-component/`) on the next flush, a new `<targetId>.<N+1>.log` is
  created and becomes current *before* that flush's chunk is written — the chunk that crossed the
  threshold lands in the NEW file, not split across both. The very first write to a brand-new
  (0-byte-written) file is never itself a rotation trigger, even if that one chunk alone exceeds the
  threshold (avoids rotating an empty file for one oversized burst).
- **FR-7 (retention)**: rotating also deletes (`removeEntry`) the oldest rotated-out files beyond the
  configured retention count (default 20). The current, not-yet-rotated file never counts against
  this or gets deleted.
- **FR-8 (full-history search)**: `searchArchive()` flushes any pending buffer first, then searches
  every file the target has ever rotated through PLUS the current one — up to 200 matching lines,
  `truncated: true` if more exist. Empty result (no error) for an empty query or no connected
  archive. An unreadable file (e.g. externally deleted) is skipped, not fatal to the rest of the
  search.
- **FR-9 (regex/case, shared with the live search)**: the same query/Regex/Case state
  `textarea-search.ts`'s search bar already tracks is passed straight through — no separate archive-
  only search UI/state.
- **FR-10 (dynamic settings)**: the rotation threshold and retention count are read fresh (not
  cached) from `../settings-dashboard-component/` on every rotation — a settings change takes effect
  on the very next rotation, no reload needed.
- **FR-11 (idempotency)**: a second `mountLogArchive()` call for the same `containerId` is a no-op
  past the first (guarded by `data-log-archive-mounted`), returning a controller equivalent to the
  first.

## Non-functional requirements

- **NFR-1 (no manifest permission)**: the File System Access API needs no `manifest.json`
  `permissions`/`host_permissions` entry — a standard Web Platform API, not a `chrome.*` extension API.
- **NFR-2 (no new dependency)**: pure DOM/Web Platform APIs, no new `package.json` dependency.
- **NFR-3 (theme-aware)**: component-specific styling uses `window.css`'s existing custom properties.
- **NFR-4 (`src/shared-v2/`-only)**: not wired into `src/shared/window.ts`/`window.html`.
- **NFR-5 (bounded transient memory)**: `searchArchive()`'s file reads are transient — held only for
  the duration of one search call, never retained afterward (contrast the original bug this whole
  feature responds to, PRD.md).
