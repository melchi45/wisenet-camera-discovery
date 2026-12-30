'use strict';

// Pictures of cameras for AI apps (docs/mcp-server.md MCP-7), one file per device
// in a folder of the user, as deviceChecks.ts does for the results. The native host
// writes them when the page sends pictures, which it does only with the setting on
// and "For AI apps" ticked for that check; mcpServer.ts reads them. No account.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { dataFolder, writePrivate } = require('./localServerFile');

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_PICTURE = 1024 * 1024;
const PICTURE = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

export type SnapshotInfo = { name: string; ip: string; mac: string; takenAt: string };
export type DeviceSnapshot = SnapshotInfo & { jpeg: string };

// A device chose these texts, and they go to an AI app.
const clean = (value: unknown): string => String(value ?? '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, 200);
const plainMac = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');

const defaultFolder = (): string => path.join(dataFolder(), 'snapshots');

function fileName({ mac, ip }: SnapshotInfo): string {
  const key = /[1-9a-f]/.test(plainMac(mac)) ? plainMac(mac) : ip;
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32) + '.json';
}

function readOne(file: string): DeviceSnapshot | null {
  try {
    const one = JSON.parse(fs.readFileSync(file, 'utf8'));
    const age = Date.now() - Date.parse(one.takenAt);
    return age <= MAX_AGE_MS && typeof one.jpeg === 'string' && typeof one.ip === 'string' && typeof one.mac === 'string' ? one : null;
  } catch {
    return null;
  }
}

/** Newest first; null: there is no folder, so nothing was shared. Deletes the
 *  ones that are too old. */
function readSnapshots(folder = defaultFolder()): DeviceSnapshot[] | null {
  let files: string[];
  try {
    files = fs.readdirSync(folder).filter((name: string) => name.endsWith('.json'));
  } catch {
    return null;
  }
  const kept: DeviceSnapshot[] = [];
  for (const name of files) {
    const one = readOne(path.join(folder, name));
    if (one !== null) kept.push(one);
    else {
      try { fs.rmSync(path.join(folder, name), { force: true }); } catch { /* the next read tries again; it is not given out */ }
    }
  }
  return kept.sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}

/** Keeps the newest picture of a device. Throws when it is no picture or cannot
 *  be written. */
function saveSnapshot(raw: any, folder = defaultFolder()): void {
  const time = Date.parse(raw?.takenAt);
  const jpeg = typeof raw?.picture === 'string' && raw.picture.length <= MAX_PICTURE ? PICTURE.exec(raw.picture)?.[1] : undefined;
  if (Number.isNaN(time) || clean(raw?.ip) === '' || jpeg === undefined) throw new Error('not a snapshot');
  const info = { name: clean(raw.name), ip: clean(raw.ip), mac: clean(raw.mac), takenAt: new Date(time).toISOString() };
  writePrivate(path.join(folder, fileName(info)), JSON.stringify({ ...info, jpeg }));
}

function clearSnapshots(folder = defaultFolder()): void {
  fs.rmSync(folder, { recursive: true, force: true });
}

/** By full IP or MAC address, the MAC address with or without separators. */
function findSnapshot(snapshots: DeviceSnapshot[], address: string): DeviceSnapshot | undefined {
  const mac = plainMac(address);
  return snapshots.find((one) => one.ip === address || (mac.length === 12 && plainMac(one.mac) === mac));
}

module.exports = { readSnapshots, saveSnapshot, clearSnapshots, findSnapshot };
