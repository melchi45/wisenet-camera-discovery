// Recording (docs/recording/ FR-10): checks files against an evidence file, which
// the native host wrote (recordingEvidence.ts). DOM-free but for File and crypto.

import { Sha256 } from './sha256';

export const EVIDENCE_ENDING = '.evidence.json';

export interface Evidence {
  signed: { recording: string; details: Record<string, string | number | boolean>; files: { name: string; size: number; sha256: string }[]; signedAt: string };
  publicKey: string;
  signature: string;
}

export type FileResult = 'same' | 'changed' | 'missing';
export interface CheckResult { isSigned: boolean; files: { name: string; result: FileResult }[]; evidence: Evidence }

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));

/** null when it is no evidence file. */
export function parseEvidence(text: string): Evidence | null {
  try {
    const told = JSON.parse(text);
    const { signed } = told;
    const isFile = (file: any): boolean => typeof file?.name === 'string' && Number.isInteger(file.size) && /^[0-9a-f]{64}$/.test(file.sha256);
    const fits = told.kind === 'wisenet-recording-evidence' && told.version === 1 && typeof told.publicKey === 'string' && typeof told.signature === 'string'
      && typeof signed?.recording === 'string' && typeof signed.signedAt === 'string' && typeof signed.details === 'object' && signed.details !== null
      && Array.isArray(signed.files) && signed.files.length > 0 && signed.files.every(isFile);
    return fits ? told : null;
  } catch {
    return null;
  }
}

async function isSignatureRight({ signed, publicKey, signature }: Evidence): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('spki', bytesOf(publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytesOf(signature), new TextEncoder().encode(JSON.stringify(signed)));
  } catch {
    return false;
  }
}

/** For people to compare: "3F2A 91BC 04D7 E815". */
export async function fingerprintOf(publicKey: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(publicKey)));
  return Array.from({ length: 4 }, (_, i) => Array.from(hash.subarray(i * 2, i * 2 + 2), (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()).join(' ');
}

const PIECE = 4 * 1024 ** 2;

/** A file to check; null when there is none of this name. */
export type OpenFile = (name: string) => Promise<{ size: number; pieces: AsyncIterable<Uint8Array>; close?(): void } | null>;

async function* piecesOf(file: File): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < file.size; at += PIECE) yield new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer());
}

/** Files that the user chose, found by name, as the parts of an MPEG-DASH folder are. */
export const openChosen = (chosen: readonly File[]): OpenFile => async (name) => {
  const file = chosen.find((one) => one.name === name);
  return file === undefined ? null : { size: file.size, pieces: piecesOf(file) };
};

/** `onProgress`: part that is done, 0 to 1. */
export async function checkEvidence(evidence: Evidence, open: OpenFile, onProgress: (part: number) => void): Promise<CheckResult> {
  const { files } = evidence.signed;
  const total = files.reduce((sum, { size }) => sum + size, 0) || 1;
  let done = 0;
  const results: CheckResult['files'] = [];
  for (const { name, size, sha256 } of files) {
    const file = await open(name.split('/').pop()!);
    let result: FileResult = 'missing';
    if (file !== null) {
      result = 'changed';
      if (file.size === size) {
        const hash = new Sha256();
        let read = 0;
        for await (const piece of file.pieces) {
          hash.update(piece);
          read += piece.length;
          onProgress((done + read) / total);
        }
        if (hash.digest() === sha256) result = 'same';
      }
      file.close?.(); // also when it was not read, for its size
    }
    done += size;
    results.push({ name, result });
  }
  return { isSigned: await isSignatureRight(evidence), files: results, evidence };
}
