// Recording (docs/recording/): writes the files for the extension page. A file, or
// for MPEG-DASH a folder, is always a new one below the folder that the user set, and
// only written while it is open here. Only cleanUpRecordings() deletes, and only what
// the list of made recordings names.

import fs from 'fs';
import os from 'os';
import path from 'path';

import { evidenceFileOf, isOwnEvidence, writeEvidence } from './recordingEvidence';

const { dataFolder } = require('../../nodejs/localServerFile');

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.mp4$/;
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;
export const MANIFEST = 'manifest.mpd';
export const DASH_NAME = /^(video|audio)-(init\.mp4|\d{5,9}\.m4s)$/;
const MAX_OPEN = 32;
const MAX_SAME_NAME = 99;

interface OpenFile { handle: fs.promises.FileHandle; path: string; folder: string; size: number }

const files = new Map<string, OpenFile>();
let counter = 0;

/** Offered to the user, not used by itself. */
export const defaultFolder = (): string => path.join(os.homedir(), 'Videos', 'Wisenet');

export function checkFolder(folder: unknown): string {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || folder.includes('\0')) throw new Error('not an absolute folder path');
  return folder;
}

async function freeBytes(folder: string): Promise<number> {
  const { bavail, bsize } = await fs.promises.statfs(folder);
  return bavail * bsize;
}

/** `isKept`: a range that the user saved. It does not go into the list, so it is never deleted as an old recording. */
export async function openRecording(root: unknown, name: unknown, isKept = false): Promise<{ id: string; name: string }> {
  const folder = checkFolder(root);
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error('not a file name');
  if (files.size >= MAX_OPEN) throw new Error('too many open files');
  await fs.promises.mkdir(folder, { recursive: true });
  for (let number = 1; number <= MAX_SAME_NAME; number++) {
    const free = number === 1 ? name : name.replace(/\.mp4$/, `-${number}.mp4`);
    try {
      const handle = await fs.promises.open(path.join(folder, free), 'wx'); // never over an existing file
      const id = `recording-${++counter}`;
      files.set(id, { handle, path: path.join(folder, free), folder, size: 0 });
      if (!isKept) await remember(path.join(folder, free));
      return { id, name: free };
    } catch (error: any) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('the file name is taken');
}

function fileOf(id: unknown): OpenFile {
  const file = files.get(String(id));
  if (file === undefined) throw new Error('not an open recording');
  return file;
}

async function writeAll(file: OpenFile, data: Buffer, position: number): Promise<void> {
  for (let done = 0; done < data.length;) done += (await file.handle.write(data, done, data.length - done, position + done)).bytesWritten;
}

/** Appends. Returns the bytes that are free on the disk. */
export async function writeRecording(id: unknown, data: unknown): Promise<number> {
  const file = fileOf(id);
  const bytes = Buffer.from(String(data ?? ''), 'base64');
  const position = file.size;
  file.size += bytes.length;
  await writeAll(file, bytes, position);
  return freeBytes(file.folder);
}

/** The recording is complete already, so a failure here is only told. `details`: null for no evidence file. */
async function addEvidence(recording: string, isFolder: boolean, details: unknown): Promise<{ evidenceError?: string }> {
  if (typeof details !== 'object' || details === null) return {};
  try {
    const parts = isFolder ? (await fs.promises.readdir(recording)).filter((name) => name === MANIFEST || DASH_NAME.test(name)).sort().map((name) => path.join(recording, name)) : [recording];
    await writeEvidence(recording, isFolder, parts, details);
    return {};
  } catch (error: any) {
    return { evidenceError: String(error?.message ?? error) };
  }
}

/** `patch`: written over the bytes at `offset`, within what was written. */
export async function closeRecording(id: unknown, patch: unknown, offset: unknown, details: unknown = null): Promise<{ evidenceError?: string }> {
  const file = fileOf(id);
  files.delete(String(id));
  try {
    if (typeof patch === 'string' && patch !== '') {
      const bytes = Buffer.from(patch, 'base64');
      if (!Number.isInteger(offset) || (offset as number) < 0 || (offset as number) + bytes.length > file.size) throw new Error('wrong place in the file');
      await file.handle.sync(); // the end is on the disk before the start names it
      await writeAll(file, bytes, offset as number);
    }
  } finally {
    await file.handle.close();
  }
  return addEvidence(file.path, false, details);
}

// ---- MPEG-DASH: a folder of its own ----

interface OpenFolder { path: string; hasManifest: boolean; part: { name: string; handle: fs.promises.FileHandle; size: number } | null }

const folders = new Map<string, OpenFolder>();

export async function openRecordingFolder(root: unknown, name: unknown, isKept = false): Promise<{ id: string; name: string }> {
  const folder = checkFolder(root);
  if (typeof name !== 'string' || !FOLDER_NAME.test(name)) throw new Error('not a folder name');
  if (folders.size >= MAX_OPEN) throw new Error('too many open folders');
  await fs.promises.mkdir(folder, { recursive: true });
  for (let number = 1; number <= MAX_SAME_NAME; number++) {
    const free = number === 1 ? name : `${name}-${number}`;
    try {
      await fs.promises.mkdir(path.join(folder, free)); // fails when it exists
      const id = `folder-${++counter}`;
      folders.set(id, { path: path.join(folder, free), hasManifest: false, part: null });
      if (!isKept) await remember(path.join(folder, free));
      return { id, name: free };
    } catch (error: any) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('the folder name is taken');
}

/** A new file, in one call or, with `more`, in several that follow each other. Only the manifest is replaced. */
export async function writeRecordingFile(id: unknown, name: unknown, data: unknown, more: boolean): Promise<number> {
  const folder = folders.get(String(id));
  if (folder === undefined) throw new Error('not an open recording');
  const isManifest = name === MANIFEST;
  if (typeof name !== 'string' || !(isManifest || DASH_NAME.test(name))) throw new Error('not a file name');
  if (folder.part !== null && folder.part.name !== name) throw new Error('another file is not finished');
  if (folder.part === null) {
    folder.part = { name, handle: await fs.promises.open(path.join(folder.path, name), isManifest && folder.hasManifest ? 'r+' : 'wx'), size: 0 };
    if (isManifest) folder.hasManifest = true;
  }
  const part = folder.part;
  const { handle } = part;
  const bytes = Buffer.from(String(data ?? ''), 'base64');
  try {
    // Over the old manifest and then cut to size: it is never empty in between.
    for (let done = 0; done < bytes.length;) done += (await handle.write(bytes, done, bytes.length - done, part.size + done)).bytesWritten;
    part.size += bytes.length;
    if (isManifest && !more) await handle.truncate(part.size);
  } finally {
    if (!more) {
      folder.part = null;
      await handle.close();
    }
  }
  return freeBytes(folder.path);
}

export async function closeRecordingFolder(id: unknown, details: unknown = null): Promise<{ evidenceError?: string }> {
  const folder = folders.get(String(id));
  if (folder === undefined) throw new Error('not an open recording');
  folders.delete(String(id));
  await folder.part?.handle.close();
  return addEvidence(folder.path, true, details);
}

// ---- The list of made recordings, and deleting old ones ----

/** Written to within this time: it may still be going on, in another host process. */
const BUSY_MS = 10 * 60 * 1000;

interface Made { path: string; /** Device and file number: another file of the same name has another one. */ key: string; at: number }

/** One file for each day, only ever appended to, so that several host processes can write. */
const listFolder = (): string => path.join(dataFolder(), 'recordings');
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

export async function keyOf(file: string): Promise<{ key: string; isDirectory: boolean; isFile: boolean } | null> {
  const stat = await fs.promises.lstat(file, { bigint: true }).catch(() => null); // a link is neither
  return stat === null ? null : { key: `${stat.dev}:${stat.ino}`, isDirectory: stat.isDirectory(), isFile: stat.isFile() };
}

/** Without the list a recording is only never deleted, so this does not fail it. */
async function remember(file: string): Promise<void> {
  try {
    const found = await keyOf(file);
    if (found === null || found.key.endsWith(':0')) return; // a network drive without file numbers
    const at = Date.now();
    await fs.promises.mkdir(listFolder(), { recursive: true, mode: 0o700 });
    await fs.promises.appendFile(path.join(listFolder(), `${dayOf(at)}.jsonl`), `${JSON.stringify({ path: file, key: found.key, at })}\n`, { mode: 0o600 });
  } catch { /* see above */ }
}

export async function madeRecordings(): Promise<{ list: string; made: Made[] }[]> {
  const names = await fs.promises.readdir(listFolder()).catch(() => [] as string[]);
  return Promise.all(names.filter((name) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(name)).map(async (name) => {
    const list = path.join(listFolder(), name);
    const made: Made[] = [];
    for (const line of (await fs.promises.readFile(list, 'utf8')).split('\n')) {
      try {
        const entry = JSON.parse(line);
        if (typeof entry.path === 'string' && typeof entry.key === 'string' && Number.isFinite(entry.at)) made.push(entry);
      } catch { /* the end of a line that a power cut left out */ }
    }
    return { list, made };
  }));
}

/** The parts of a recording that this program writes, with their size and last change; null for anything else. */
async function partsOf({ path: recording, key }: Made): Promise<{ files: string[]; isFolder: boolean; size: number; changed: number } | null> {
  const found = await keyOf(recording);
  if (found === null || found.key !== key || !(found.isFile || found.isDirectory)) return null;
  if (found.isFile && !NAME.test(path.basename(recording))) return null;
  const files = found.isFile ? [recording]
    : (await fs.promises.readdir(recording)).filter((name) => name === MANIFEST || DASH_NAME.test(name)).map((name) => path.join(recording, name));
  const evidence = evidenceFileOf(recording, found.isDirectory);
  if (await isOwnEvidence(evidence, recording)) files.push(evidence);
  let size = 0;
  let changed = 0;
  for (const file of files) {
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile()) return null;
    size += stat.size;
    changed = Math.max(changed, stat.mtimeMs);
  }
  return { files, isFolder: found.isDirectory, size, changed };
}

const isLimit = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Deletes recordings that this program made directly in `root`: those older than `days`, then the oldest until the rest has at most
 *  `gigabytes`. Without a limit it does nothing. */
export async function cleanUpRecordings(root: unknown, days: unknown, gigabytes: unknown, now = Date.now()): Promise<{ deleted: number; bytes: number }> {
  const folder = path.resolve(checkFolder(root));
  const result = { deleted: 0, bytes: 0 };
  if (!isLimit(days) && !isLimit(gigabytes)) return result;
  if (!(await keyOf(folder))?.isDirectory) return result; // a drive that is not connected now
  const lists = await madeRecordings();
  const here: { made: Made; parts: NonNullable<Awaited<ReturnType<typeof partsOf>>> }[] = [];
  for (const made of lists.flatMap((list) => list.made)) {
    if (path.dirname(path.resolve(made.path)) !== folder) continue;
    const parts = await partsOf(made).catch(() => null);
    if (parts !== null) here.push({ made, parts });
  }
  here.sort((a, b) => a.made.at - b.made.at);
  let total = here.reduce((sum, { parts }) => sum + parts.size, 0);
  for (const { made, parts } of here) {
    if (now - Math.max(parts.changed, made.at) < BUSY_MS) continue;
    const isOld = isLimit(days) && now - Math.max(parts.changed, made.at) > days * 86400000;
    if (!isOld && !(isLimit(gigabytes) && total > gigabytes * 1e9)) continue;
    try {
      for (const file of parts.files) await fs.promises.unlink(file);
      if (parts.isFolder) await fs.promises.rmdir(made.path).catch(() => {}); // stays when something else is in it
    } catch {
      continue; // open in a player, or no permission: the next time
    }
    total -= parts.size;
    result.deleted++;
    result.bytes += parts.size;
  }
  // A day of which nothing is left. Another folder may only not be connected now.
  for (const { list, made } of lists) {
    if (path.basename(list, '.jsonl') >= dayOf(now - 2 * 86400000) || made.some((entry) => path.dirname(path.resolve(entry.path)) !== folder)) continue;
    if ((await Promise.all(made.map((entry) => keyOf(entry.path)))).every((found) => found === null)) await fs.promises.rm(list, { force: true });
  }
  return result;
}
