// Recording (docs/recording/): writes the files for the extension page. A file is
// always a new one, below the folder that the user set, and only written while it
// is open here: no command can change or delete a file that exists.

import fs from 'fs';
import os from 'os';
import path from 'path';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.mp4$/;
const MAX_OPEN = 32;
const MAX_SAME_NAME = 99;

interface OpenFile { handle: fs.promises.FileHandle; folder: string; size: number }

const files = new Map<string, OpenFile>();
let counter = 0;

/** Offered to the user, not used by itself. */
export const defaultFolder = (): string => path.join(os.homedir(), 'Videos', 'Wisenet');

export async function openRecording(folder: unknown, name: unknown): Promise<{ id: string; name: string }> {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || folder.includes('\0')) throw new Error('not an absolute folder path');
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
  const { bavail, bsize } = await fs.promises.statfs(file.folder);
  return bavail * bsize;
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
