// Evidence files (docs/recording/ FR-10): the checksums of a finished recording,
// with what is known about it, signed with a key of this computer. The key never
// leaves this process.

import fs from 'fs';
import path from 'path';

const crypto = require('crypto');
const { dataFolder } = require('../../nodejs/localServerFile');

export const EVIDENCE_ENDING = '.evidence.json';
const KIND = 'wisenet-recording-evidence';

const keyFile = (): string => path.join(dataFolder(), 'recording-key.pem');

function readOrCreateKey(): any {
  const file = keyFile();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // As accountVault.ts: complete under another name, and linked only if no other host process was faster.
    const draft = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    fs.writeFileSync(draft, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    try {
      fs.linkSync(draft, file);
    } catch (error: any) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      fs.unlinkSync(draft);
    }
  }
  return crypto.createPrivateKey(fs.readFileSync(file)); // a damaged one is an error, not replaced
}

const publicKeyOf = (key: any): Buffer => crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });

/** Of this computer, for telling its evidence files from others. */
export const evidenceKey = (): string => publicKeyOf(readOrCreateKey()).toString('base64');

async function checksumOf(file: string): Promise<{ size: number; sha256: string }> {
  const hash = crypto.createHash('sha256');
  let size = 0;
  for await (const piece of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    hash.update(piece);
    size += piece.length;
  }
  return { size, sha256: hash.digest('hex') };
}

const TEXTS = ['address', 'channel', 'name', 'model', 'serialNumber', 'macAddress', 'firmware', 'startedAt', 'endedAt', 'cameraTime', 'rangeStart', 'rangeEnd', 'cutFrom', 'changed', 'format', 'program'];

/** What the page tells about the recording; only what is known here, as short text. */
function detailsFrom(told: any): Record<string, string | number | boolean> {
  const details: Record<string, string | number | boolean> = {};
  for (const name of TEXTS) if (typeof told?.[name] === 'string' && told[name] !== '') details[name] = told[name].slice(0, 200);
  if (Number.isFinite(told?.seconds)) details.seconds = Math.round(told.seconds * 1000) / 1000;
  if (typeof told?.sound === 'boolean') details.sound = told.sound;
  return details;
}

/** Beside an MP4 file, and in the folder of MPEG-DASH: all of it can be chosen at once for a check. */
export const evidenceFileOf = (recording: string, isFolder: boolean): string =>
  path.join(isFolder ? recording : path.dirname(recording), path.basename(recording) + EVIDENCE_ENDING);

/** Never over an existing file. `files`: the whole recording, by full path. */
export async function writeEvidence(recording: string, isFolder: boolean, files: readonly string[], told: unknown): Promise<void> {
  const key = readOrCreateKey();
  const list: { name: string; size: number; sha256: string }[] = [];
  for (const file of files) list.push({ name: path.basename(file), ...await checksumOf(file) });
  const signed = { recording: path.basename(recording), details: detailsFrom(told), files: list, signedAt: new Date().toISOString() };
  // Over the text of JSON.stringify(signed). P1363 is what the browser's crypto.subtle checks.
  const signature = crypto.sign('sha256', Buffer.from(JSON.stringify(signed)), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
  const text = JSON.stringify({ kind: KIND, version: 1, signed, publicKey: publicKeyOf(key).toString('base64'), signature }, null, 1);
  await fs.promises.writeFile(evidenceFileOf(recording, isFolder), `${text}\n`, { flag: 'wx' });
}

/** Whether `file` is the evidence file that this computer made for `recording`. */
export async function isOwnEvidence(file: string, recording: string): Promise<boolean> {
  try {
    if (!(await fs.promises.lstat(file)).isFile() || !fs.existsSync(keyFile())) return false;
    const { kind, signed, signature } = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    return kind === KIND && signed.recording === path.basename(recording)
      && crypto.verify('sha256', Buffer.from(JSON.stringify(signed)), { key: crypto.createPublicKey(readOrCreateKey()), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}
