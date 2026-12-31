// Recording (docs/recording/): writes the files for the extension page. A file, or
// for MPEG-DASH a folder, is always a new one below the folder that the user set, and
// only written while it is open here: no command can change or delete what exists.

import fs from 'fs';
import os from 'os';
import path from 'path';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.mp4$/;
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;
const MANIFEST = 'manifest.mpd';
const DASH_NAME = /^(video|audio)-(init\.mp4|\d{5,9}\.m4s)$/;
const MAX_OPEN = 32;
const MAX_SAME_NAME = 99;

interface OpenFile { handle: fs.promises.FileHandle; folder: string; size: number }

const files = new Map<string, OpenFile>();
let counter = 0;

/** Offered to the user, not used by itself. */
export const defaultFolder = (): string => path.join(os.homedir(), 'Videos', 'Wisenet');

function checkFolder(folder: unknown): string {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || folder.includes('\0')) throw new Error('not an absolute folder path');
  return folder;
}

async function freeBytes(folder: string): Promise<number> {
  const { bavail, bsize } = await fs.promises.statfs(folder);
  return bavail * bsize;
}

export async function openRecording(root: unknown, name: unknown): Promise<{ id: string; name: string }> {
  const folder = checkFolder(root);
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error('not a file name');
  if (files.size >= MAX_OPEN) throw new Error('too many open files');
  await fs.promises.mkdir(folder, { recursive: true });
  for (let number = 1; number <= MAX_SAME_NAME; number++) {
    const free = number === 1 ? name : name.replace(/\.mp4$/, `-${number}.mp4`);
    try {
      const handle = await fs.promises.open(path.join(folder, free), 'wx'); // never over an existing file
      const id = `recording-${++counter}`;
      files.set(id, { handle, folder, size: 0 });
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

/** `patch`: written over the bytes at `offset`, within what was written. */
export async function closeRecording(id: unknown, patch: unknown, offset: unknown): Promise<void> {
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
}

// ---- MPEG-DASH: a folder of its own ----

interface OpenFolder { path: string; hasManifest: boolean; part: { name: string; handle: fs.promises.FileHandle; size: number } | null }

const folders = new Map<string, OpenFolder>();

export async function openRecordingFolder(root: unknown, name: unknown): Promise<{ id: string; name: string }> {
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

export async function closeRecordingFolder(id: unknown): Promise<void> {
  const folder = folders.get(String(id));
  if (folder === undefined) throw new Error('not an open recording');
  folders.delete(String(id));
  await folder.part?.handle.close();
}
