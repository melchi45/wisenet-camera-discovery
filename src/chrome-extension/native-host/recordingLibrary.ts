// The list of recordings, and their files for the page to play (docs/recording/ FR-12).
// Read only. Files go over HTTP, as a player asks for parts of a file of several GB and
// a native message holds 1 MB: on 127.0.0.1, a free port, and only below a path that
// nobody can guess. The server ends with this process, when the dialog closes.

import fs from 'fs';
import http, { type IncomingMessage, type ServerResponse } from 'http';
import path from 'path';

import { EVIDENCE_ENDING } from './recordingEvidence';
import { checkFolder, DASH_NAME, keyOf, madeRecordings, MANIFEST } from './recordingFiles';
import { lapseFile, listLapses, type Lapse } from './timeLapse';

const crypto = require('crypto');

/** As the page names them: address, channel, date and time. Nothing else in the folder is listed. */
const RECORDED = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}_ch[A-Za-z0-9.-]{1,10}_\d{8}-\d{6}(_hidden|_timelapse)?(-\d{1,2})?(\.mp4)?$/;
const MAX_LISTED = 10000;

/** `isMade`: it is in the list of recordings as they were made, so its name has the PC's time. `size`: null for a folder, whose hundreds of files would have to be asked. */
export interface Listed { id: string; name: string; folder: string; isFolder: boolean; size: number | null; changed: number; hasEvidence: boolean; isMade: boolean }

const known = new Map<string, { path: string; isFolder: boolean }>();
let listed: Listed[] = [];
let counter = 0;
let server: { url: string } | null = null;

async function look(recording: string): Promise<Omit<Listed, 'id' | 'isMade'> | null> {
  const name = path.basename(recording);
  const stat = await fs.promises.lstat(recording).catch(() => null); // a link is neither
  const isFolder = stat?.isDirectory() === true;
  if (stat === null || !RECORDED.test(name) || !(isFolder ? !name.endsWith('.mp4') : stat.isFile() && name.endsWith('.mp4'))) return null;
  const folder = path.dirname(recording);
  const manifest = isFolder ? await fs.promises.lstat(path.join(recording, MANIFEST)).catch(() => null) : stat;
  if (manifest?.isFile() !== true) return null;
  const evidence = await fs.promises.lstat(path.join(isFolder ? recording : folder, name + EVIDENCE_ENDING)).catch(() => null);
  return { name, folder, isFolder, size: isFolder ? null : stat.size, changed: manifest.mtimeMs, hasEvidence: evidence?.isFile() === true };
}

/** Makes the list, for `<url>list`: what this program recorded, wherever it is, and the recordings in the set folder. */
export async function listRecordings(root: unknown): Promise<{ url: string }> {
  const paths = new Set<string>();
  const madeHere = new Set<string>();
  if (root !== '') {
    const folder = path.resolve(checkFolder(root));
    for (const name of await fs.promises.readdir(folder).catch(() => [] as string[])) if (RECORDED.test(name)) paths.add(path.join(folder, name));
  }
  for (const { path: made, key } of (await madeRecordings()).flatMap((list) => list.made)) {
    const full = path.resolve(made);
    if ((await keyOf(full))?.key !== key) continue;
    paths.add(full);
    madeHere.add(full);
  }
  const found: { path: string; told: Omit<Listed, 'id'> }[] = [];
  for (const one of paths) {
    const told = await look(one).catch(() => null);
    if (told !== null) found.push({ path: one, told: { ...told, isMade: madeHere.has(one) } });
  }
  found.sort((a, b) => b.told.changed - a.told.changed);
  known.clear();
  listed = found.slice(0, MAX_LISTED).map(({ path: recording, told }) => {
    const id = String(++counter); // never used again, so that an old one plays nothing else
    known.set(id, { path: recording, isFolder: told.isFolder });
    return { id, ...told };
  });
  server ??= await serve();
  return server;
}

/** Time-lapses in the set folder (docs/time-lapse/). Their pictures are below `<url><id>/<day>/`. */
export async function lapsesIn(root: unknown): Promise<{ url: string; lapses: Lapse[] }> {
  const lapses = await listLapses(root);
  server ??= await serve();
  return { ...server, lapses };
}

/** The file behind a path; null for everything that is no part of a listed recording. */
function fileOf(id: string, part: string): { file: string; type: string } | null {
  const recording = known.get(id);
  if (recording === undefined) return null;
  const evidence = path.basename(recording.path) + EVIDENCE_ENDING;
  const folder = recording.isFolder ? recording.path : path.dirname(recording.path);
  if (part === 'evidence') return { file: path.join(folder, evidence), type: 'application/json' };
  if (!recording.isFolder) return part === 'video' ? { file: recording.path, type: 'video/mp4' } : null;
  return part === MANIFEST ? { file: path.join(folder, part), type: 'application/dash+xml' } : DASH_NAME.test(part) ? { file: path.join(folder, part), type: 'video/mp4' } : null;
}

/** `bytes=a-b`, `a-` and `-n`; null for a range that the file does not have. */
export function rangeOf(header: string | undefined, size: number): { start: number; end: number; isPart: boolean } | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? '') ?? [];
  if (from === undefined || (from === '' && to === '')) return { start: 0, end: size - 1, isPart: false }; // several ranges: all of it is allowed
  const start = from === '' ? Math.max(0, size - Number(to)) : Number(from);
  const end = from === '' || to === '' ? size - 1 : Math.min(size - 1, Number(to));
  return start > end ? null : { start, end, isPart: true };
}

async function answer(request: IncomingMessage, response: ServerResponse, token: string, host: string): Promise<void> {
  const refuse = (status: number): void => { response.writeHead(status).end(); };
  // Another name for this address would be a web page that had it resolved here (DNS rebinding).
  if (request.headers.host !== host) return refuse(403);
  const [, told = '', id = '', part = '', ...rest] = (request.url ?? '').split('/');
  const [given, wanted] = [Buffer.from(told), Buffer.from(token)];
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return refuse(403);
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405);
  const { origin } = request.headers;
  const headers: Record<string, string | number> = {
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    ...(origin?.startsWith('chrome-extension://') ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Content-Length, Content-Range', Vary: 'Origin' } : {}),
  };
  if (id === 'list') { // thousands of them are more than a native message holds
    response.writeHead(200, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify(listed));
    return;
  }
  const lapse = rest.length < 2 ? await lapseFile(id, part, rest[0]) : null;
  if (Array.isArray(lapse)) {
    response.writeHead(200, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify(lapse));
    return;
  }
  const wantedFile = lapse ?? (rest.length === 0 ? fileOf(id, part) : null);
  if (wantedFile === null) return refuse(404);
  let handle: fs.promises.FileHandle;
  try {
    if (!(await fs.promises.lstat(wantedFile.file)).isFile()) return refuse(404);
    handle = await fs.promises.open(wantedFile.file, 'r');
  } catch {
    return refuse(404);
  }
  try {
    const { size } = await handle.stat();
    const range = rangeOf(request.headers.range, size);
    headers['Content-Type'] = wantedFile.type;
    if (range === null) {
      response.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    const { start, end, isPart } = range;
    response.writeHead(isPart ? 206 : 200, { ...headers, 'Content-Length': end - start + 1, ...(isPart ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
    if (request.method === 'HEAD' || size === 0) {
      response.end();
      return;
    }
    if (response.destroyed) return; // a player drops a request when it is moved: 'close' would not come again
    const stream = handle.createReadStream({ start, end, autoClose: false, highWaterMark: 256 * 1024 });
    await new Promise<void>((resolve) => {
      response.on('close', resolve); // also when the player asks for another place
      stream.on('error', () => response.destroy());
      stream.pipe(response);
    });
    stream.destroy();
  } finally {
    await handle.close().catch(() => {});
  }
}

function serve(): Promise<{ url: string }> {
  const token = crypto.randomBytes(24).toString('hex');
  return new Promise((resolve, reject) => {
    let host = '';
    const listener = http.createServer((request, response) => {
      answer(request, response, token, host).catch(() => response.destroy());
    });
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      host = `127.0.0.1:${(listener.address() as { port: number }).port}`;
      listener.unref(); // ends with the process
      resolve({ url: `http://${host}/${token}/` });
    });
  });
}
