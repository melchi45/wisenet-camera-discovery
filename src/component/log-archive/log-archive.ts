// Optional per-panel companion to src/component/textarea-search/ -- lets
// log content that would otherwise be trimmed away by helpers.ts's
// LOG_PANEL_MAX_CHARS cap (FR-12.7) be preserved to real files on disk
// instead of discarded, via the File System Access API
// (window.showDirectoryPicker()), with size-based rotation so no single
// file grows unbounded across a very long (e.g. day-long) session. See
// docs/log-archive-component/ for the full spec.
//
// Feature-detected and fully optional: on any browser without
// showDirectoryPicker() (or before the user has connected a folder), every
// exported function here is a no-op for that target -- the log panel
// behaves exactly as it did before this component existed. Verified (Chrome
// for Developers docs, Chromium issue 40240444) to work from this
// extension's window.html: the one documented restriction
// (showDirectoryPicker() failing) is specific to extension **popups**, and
// window.html is opened via chrome.windows.create() (a real window, not
// manifest.json's default_popup) -- see background.ts. No manifest
// permission entry is needed; it's a standard Web Platform API, not a
// chrome.* extension API.
//
// ONE shared directory covers all four panels (debug/result/rtsp/
// onvif_info) -- connecting from any single panel's button also connects
// the other three, each writing its own `<targetId>.<N>.log` inside it,
// rather than prompting the user four separate times for four separate
// files.
//
// No cross-reload persistence in this first version -- the connection is
// session-only; see docs/log-archive-component/PRD.md's Non-Goals.
//
// Rotation threshold/retention count are user-configurable at runtime via
// src/component/settings-dashboard/ (read fresh from there on every
// rotation, not cached) -- see docs/settings-dashboard-component/.

import { onLocaleChanged, t, translateElement, type MessageKey } from '../i18n/i18n';
import { getLogArchiveSettings } from '../settings-dashboard/settings-dashboard';

// showDirectoryPicker() and its options type aren't in this repo's
// installed TypeScript's lib.dom.d.ts yet (FileSystemDirectoryHandle/
// FileSystemFileHandle/FileSystemWritableFileStream already are) --
// minimal ambient signature for just what this file calls, scoped to this
// module only.
interface DirectoryPickerOptions {
  mode?: 'read' | 'readwrite';
}
declare function showDirectoryPicker(options?: DirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;

export interface MountLogArchiveOptions {
  /** id of an EXISTING, normally-empty wrapper element this component
   *  renders its "Save to file" button + status into. */
  containerId: string;
  /** id of the panel's <textarea> this archive is associated with --
   *  purely a registry key and this panel's file-name prefix
   *  (`<targetId>.<N>.log`). This component never reads/writes the
   *  <textarea> directly (helpers.ts's appendLogPanelLine() is the only
   *  caller that feeds it content, via appendToArchive()). */
  targetId: string;
}

export interface ArchiveSearchResult {
  lines: string[];
  truncated: boolean;
  error: string | null;
}

export interface LogArchiveController {
  isConnected(): boolean;
  /** Flushes any pending buffered content, then searches EVERY file this
   *  target has ever rotated through (not just the current one, and not
   *  limited to what's still buffered) for lines matching the query -- up
   *  to MAX_ARCHIVE_RESULTS, `truncated: true` if more exist. Empty result
   *  (no error) if nothing is connected for this target, or `query` is
   *  empty. */
  searchArchive(query: string, useRegex: boolean, caseSensitive: boolean): Promise<ArchiveSearchResult>;
}

const MAX_ARCHIVE_RESULTS = 200;
const FLUSH_THRESHOLD_CHARS = 32_000;
const FLUSH_INTERVAL_MS = 3000;

/** Once a target's current file would exceed this many characters, rotate
 *  to a new `<targetId>.<N+1>.log` instead of continuing to grow it --
 *  keeps any single file a manageable size to open/search while the
 *  overall archive stays effectively unbounded (PRD.md: removing the old
 *  100,000-character total cap without reintroducing the original
 *  unbounded-single-string memory leak, since this is disk, not memory,
 *  and never held as one giant in-memory string except transiently during
 *  a search). Read fresh from the Settings Dashboard's store on every
 *  rotation (not cached), so a mid-session change takes effect on the very
 *  next rotation -- no reload needed. */
function getRotateThresholdChars(): number {
  return Math.max(1, getLogArchiveSettings().rotateThresholdMB) * 1024 * 1024;
}

/** Oldest rotated-out files beyond this count are deleted (`removeEntry`)
 *  as part of rotating -- bounds total disk usage per target to roughly
 *  `maxRotatedFiles * rotateThresholdMB`. The CURRENT (not-yet-rotated)
 *  file doesn't count against this and is never deleted. Same
 *  read-fresh-every-time convention as getRotateThresholdChars() above. */
function getMaxRotatedFiles(): number {
  return Math.max(0, getLogArchiveSettings().maxRotatedFiles);
}

function isFileSystemAccessSupported(): boolean {
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

function escapeForPlainSearch(query: string): string {
  return query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildRegex(query: string, useRegex: boolean, caseSensitive: boolean): { regex: RegExp | null; error: string | null } {
  try {
    return { regex: new RegExp(useRegex ? query : escapeForPlainSearch(query), caseSensitive ? '' : 'i'), error: null };
  } catch (e) {
    return { regex: null, error: e instanceof Error ? e.message : String(e) };
  }
}

interface ArchiveEntry {
  directoryHandle: FileSystemDirectoryHandle;
  targetId: string;
  currentHandle: FileSystemFileHandle;
  currentFileName: string;
  currentIndex: number;
  /** Characters written to `currentFileName` so far -- this file only ever
   *  writes plain UTF-8 log text via `write(string)`, so `.length` doubles
   *  as the seek offset for the next write. */
  writtenLength: number;
  /** Names of this target's PAST rotated-out files, oldest first (not
   *  including the current one) -- tracked in memory rather than
   *  re-enumerating the directory (this TS/browser combination's
   *  FileSystemDirectoryHandle has no typed async-iteration method
   *  available here anyway), both for searchArchive() and for pruning
   *  beyond MAX_ROTATED_FILES_PER_TARGET. */
  rotatedFileNames: string[];
  buffer: string;
  flushTimer: ReturnType<typeof setTimeout> | null;
  /** Chains flush()/rotate() calls so concurrent appends/searches never
   *  open two writable streams against the same handle, or rotate twice
   *  for the same threshold crossing. */
  flushing: Promise<void>;
}

/** Per-target registry, same pattern as textarea-search.ts's
 *  controllersByTargetId -- lets helpers.ts's appendLogPanelLine() (a free
 *  function with no reference to any mountLogArchive() controller) hand
 *  off trimmed content by id alone. */
const archivesByTargetId = new Map<string, ArchiveEntry>();

let directoryHandle: FileSystemDirectoryHandle | null = null;
let directoryConnectPromise: Promise<FileSystemDirectoryHandle> | null = null;
/** Fired once, right after `directoryHandle` is first set -- lets every
 *  OTHER already-mounted panel (not the one whose button was actually
 *  clicked) open its own file and update its own status reactively,
 *  without needing its own click. */
const directoryConnectListeners: Array<() => void> = [];

async function ensureDirectoryConnected(): Promise<FileSystemDirectoryHandle> {
  if (directoryHandle !== null) {
    return directoryHandle;
  }
  if (directoryConnectPromise === null) {
    directoryConnectPromise = showDirectoryPicker({ mode: 'readwrite' })
      .then((handle) => {
        directoryHandle = handle;
        directoryConnectListeners.slice().forEach((listener) => listener());
        return handle;
      })
      .catch((error) => {
        directoryConnectPromise = null; // allow retrying after a failed/cancelled pick
        throw error;
      });
  }
  return directoryConnectPromise;
}

/** Finds the first `<targetId>.<N>.log` (N starting at `startIndex`) that
 *  does NOT already exist in `dir` -- avoids ever colliding with a file
 *  left over from an earlier session (this component has no cross-reload
 *  memory of which index it last used) rather than assuming `startIndex`
 *  itself is free. */
async function findNextAvailableFileName(
  dir: FileSystemDirectoryHandle,
  targetId: string,
  startIndex: number
): Promise<{ name: string; index: number }> {
  let index = startIndex;
  for (;;) {
    const name = `${targetId}.${index}.log`;
    try {
      await dir.getFileHandle(name);
      index += 1; // already exists -- try the next index
    } catch {
      return { name, index }; // doesn't exist -- safe to create
    }
  }
}

async function openTargetFile(config: MountLogArchiveOptions, dir: FileSystemDirectoryHandle): Promise<ArchiveEntry> {
  const existing = archivesByTargetId.get(config.targetId);
  if (existing !== undefined) {
    return existing;
  }
  const { name, index } = await findNextAvailableFileName(dir, config.targetId, 1);
  const handle = await dir.getFileHandle(name, { create: true });
  const entry: ArchiveEntry = {
    directoryHandle: dir,
    targetId: config.targetId,
    currentHandle: handle,
    currentFileName: name,
    currentIndex: index,
    writtenLength: 0,
    rotatedFileNames: [],
    buffer: '',
    flushTimer: null,
    flushing: Promise.resolve(),
  };
  archivesByTargetId.set(config.targetId, entry);
  return entry;
}

async function rotate(entry: ArchiveEntry): Promise<void> {
  entry.rotatedFileNames.push(entry.currentFileName);

  const { name, index } = await findNextAvailableFileName(entry.directoryHandle, entry.targetId, entry.currentIndex + 1);
  entry.currentHandle = await entry.directoryHandle.getFileHandle(name, { create: true });
  entry.currentFileName = name;
  entry.currentIndex = index;
  entry.writtenLength = 0;

  while (entry.rotatedFileNames.length > getMaxRotatedFiles()) {
    const oldest = entry.rotatedFileNames.shift()!;
    try {
      await entry.directoryHandle.removeEntry(oldest);
    } catch (error) {
      console.error('logArchive: failed to prune old rotated file', oldest, error);
    }
  }
}

async function flush(entry: ArchiveEntry): Promise<void> {
  if (entry.buffer === '') {
    return;
  }
  if (entry.flushTimer !== null) {
    clearTimeout(entry.flushTimer);
    entry.flushTimer = null;
  }
  const chunk = entry.buffer;
  entry.buffer = '';

  if (entry.writtenLength > 0 && entry.writtenLength + chunk.length > getRotateThresholdChars()) {
    await rotate(entry);
  }

  const writable = await entry.currentHandle.createWritable({ keepExistingData: true });
  await writable.seek(entry.writtenLength);
  await writable.write(chunk);
  await writable.close();
  entry.writtenLength += chunk.length;
}

function scheduleFlush(entry: ArchiveEntry): Promise<void> {
  const next = entry.flushing.catch(() => undefined).then(() => flush(entry));
  entry.flushing = next;
  return next;
}

/** No-op for any targetId with no connected archive (the common case --
 *  most panels never have one). Called from helpers.ts's
 *  appendLogPanelLine() with the text about to be trimmed off the live
 *  textarea, instead of it being discarded (FR-12.7). Buffers in memory;
 *  flushed to disk once the buffer crosses FLUSH_THRESHOLD_CHARS or after
 *  FLUSH_INTERVAL_MS of no further appends, whichever comes first --
 *  batches disk I/O rather than a full open/seek/write/close cycle per log
 *  line, which would be far too slow for a busy panel (ONVIF can append
 *  once per video frame). */
export function appendToArchive(targetId: string, text: string): void {
  const entry = archivesByTargetId.get(targetId);
  if (entry === undefined || text === '') {
    return;
  }
  entry.buffer += text;
  if (entry.buffer.length >= FLUSH_THRESHOLD_CHARS) {
    scheduleFlush(entry).catch((error) => console.error('logArchive: flush failed', error));
    return;
  }
  if (entry.flushTimer === null) {
    entry.flushTimer = setTimeout(() => {
      entry.flushTimer = null;
      scheduleFlush(entry).catch((error) => console.error('logArchive: flush failed', error));
    }, FLUSH_INTERVAL_MS);
  }
}

async function readFileText(dir: FileSystemDirectoryHandle, entry: ArchiveEntry, name: string): Promise<string | null> {
  try {
    const handle = name === entry.currentFileName ? entry.currentHandle : await dir.getFileHandle(name);
    return await (await handle.getFile()).text();
  } catch (error) {
    console.error('logArchive: failed to read', name, 'for search -- skipping it', error);
    return null; // e.g. externally deleted between rotation and now
  }
}

async function connectAndOpen(config: MountLogArchiveOptions): Promise<FileSystemDirectoryHandle | null> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await ensureDirectoryConnected();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return null; // User cancelled the picker -- not an error.
    }
    throw error;
  }
  await openTargetFile(config, dir);
  return dir;
}

/** Idempotent -- guarded by `data-log-archive-mounted`, same convention as
 *  every other mount*() component here. */
export function mountLogArchive(config: MountLogArchiveOptions): LogArchiveController {
  const container = document.getElementById(config.containerId);
  if (container === null) {
    throw new Error(`mountLogArchive: no element with id "${config.containerId}"`);
  }

  const controller: LogArchiveController = {
    isConnected: () => archivesByTargetId.has(config.targetId),
    searchArchive: async (query, useRegex, caseSensitive) => {
      const entry = archivesByTargetId.get(config.targetId);
      if (entry === undefined || query === '') {
        return { lines: [], truncated: false, error: null };
      }
      try {
        await scheduleFlush(entry);
      } catch (error) {
        // A flush failure (e.g. permission revoked mid-session) shouldn't
        // block reading whatever already made it to disk.
        console.error('logArchive: pre-search flush failed', error);
      }
      const { regex, error } = buildRegex(query, useRegex, caseSensitive);
      if (regex === null) {
        return { lines: [], truncated: false, error };
      }

      const fileNames = [...entry.rotatedFileNames, entry.currentFileName];
      const matching: string[] = [];
      let truncated = false;
      for (const name of fileNames) {
        const text = await readFileText(entry.directoryHandle, entry, name);
        if (text === null) {
          continue;
        }
        for (const line of text.split('\n')) {
          if (regex.test(line)) {
            matching.push(line);
            if (matching.length > MAX_ARCHIVE_RESULTS) {
              truncated = true;
              break;
            }
          }
        }
        if (truncated) {
          break;
        }
      }
      return { lines: truncated ? matching.slice(0, MAX_ARCHIVE_RESULTS) : matching, truncated, error: null };
    },
  };

  if (container.dataset.logArchiveMounted === 'true' || !isFileSystemAccessSupported()) {
    container.dataset.logArchiveMounted = 'true';
    return controller;
  }

  container.classList.add('la-archive');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'la-connect-button';
  translateElement(button, 'log.saveToFile');

  const status = document.createElement('span');
  status.className = 'la-status';
  // The folder's name is in the text, so it is kept to write it again when
  // the language changes.
  let statusKey: MessageKey = 'status.notConnected';
  let folderName = '';
  const renderStatus = (): void => {
    status.textContent = t(statusKey, { name: folderName });
  };
  const showConnected = (dir: FileSystemDirectoryHandle): void => {
    statusKey = 'log.connectedTo';
    folderName = dir.name;
    renderStatus();
    translateElement(button, 'log.connectedButton');
    button.disabled = true;
  };
  const showFailed = (): void => {
    statusKey = 'log.connectFailed';
    renderStatus();
  };
  renderStatus();
  onLocaleChanged(renderStatus);

  container.append(button, status);

  button.addEventListener('click', () => {
    connectAndOpen(config).then((dir) => {
      if (dir !== null) showConnected(dir);
    }).catch((error) => {
      console.error('logArchive: connect failed', error);
      showFailed();
    });
  });

  // Another panel's button may connect the shared directory later --
  // react to that by opening this panel's own file, without needing its
  // own click.
  directoryConnectListeners.push(() => {
    if (directoryHandle === null) {
      return;
    }
    openTargetFile(config, directoryHandle)
      .then(() => {
        showConnected(directoryHandle!);
      })
      .catch((error) => {
        console.error('logArchive: failed to open target file after directory connect', error);
        showFailed();
      });
  });
  // Covers the (currently theoretical, since all four panels mount before
  // any click is possible) case of mounting after the directory was
  // already connected by something else.
  if (directoryHandle !== null) {
    directoryConnectListeners[directoryConnectListeners.length - 1]();
  }

  window.addEventListener('beforeunload', () => {
    const entry = archivesByTargetId.get(config.targetId);
    if (entry !== undefined && entry.buffer !== '') {
      // Best-effort -- 'beforeunload' doesn't reliably wait for async work,
      // so a burst right before close can still be lost; the periodic timer
      // already keeps that window small (FLUSH_INTERVAL_MS).
      void flush(entry);
    }
  });

  container.dataset.logArchiveMounted = 'true';
  return controller;
}
