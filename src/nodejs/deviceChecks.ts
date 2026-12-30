'use strict';

// Results of the extension's "Check devices" for AI apps (docs/mcp-server.md
// MCP-3), in a file of the user, because an MCP server is another process. The
// native host writes it when the page sends results, which it does only with the
// setting on; mcpServer.ts reads it. No account and no picture.

const fs = require('fs');
const path = require('path');
const { dataFolder, writePrivate } = require('./localServerFile');

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_KEPT = 1000;

/** Text for one that is missing: the device has none, or did not answer. */
type Missing = 'not available' | 'no answer';
export type DeviceCheck = {
  name: string; ip: string; mac: string; checkedAt: string;
  model: string; firmware: string; serial: string;
  storage: { type: string; status: string; usedPercent: number | null }[] | Missing;
  recording: { channels: number[]; normal: string; event: string }[] | Missing;
  clock: { offsetSeconds: number; sync: string } | Missing;
};

// A device chose these texts, and they go to an AI app.
const clean = (value: unknown): string => String(value ?? '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, 200);
const list = (value: unknown): any[] => (Array.isArray(value) ? value.slice(0, 256) : []);
const plainMac = (value: string) => value.toLowerCase().replace(/[^0-9a-f]/g, '');
const keyOf = ({ mac, ip }: DeviceCheck) => (/[1-9a-f]/.test(plainMac(mac)) ? plainMac(mac) : ip);

function item<T>(raw: any, read: (value: any) => T): T | Missing {
  return raw?.state === 'ok' ? read(raw.value) : raw?.state === 'noAnswer' ? 'no answer' : 'not available';
}

/** Only the fields that are meant for it, whatever the page sent. null: no result. */
function toDeviceCheck(raw: any): DeviceCheck | null {
  const time = Date.parse(raw?.checkedAt);
  const readings = raw?.readings;
  if (Number.isNaN(time) || clean(raw.ip) === '' || clean(readings?.model) === '') return null;
  return {
    name: clean(raw.name), ip: clean(raw.ip), mac: clean(raw.mac), checkedAt: new Date(time).toISOString(),
    model: clean(readings.model), firmware: clean(readings.firmware), serial: clean(readings.serial),
    storage: item(readings.storage, (value) => list(value).map((one) => (
      { type: clean(one?.type), status: clean(one?.status), usedPercent: Number.isFinite(one?.used) ? one.used : null }))),
    recording: item(readings.recording, (value) => list(value).map((one) => (
      { channels: list(one?.channels).filter(Number.isInteger), normal: clean(one?.normal), event: clean(one?.event) }))),
    clock: item(readings.clock, (value) => ({ offsetSeconds: Number(value?.offsetSeconds) || 0, sync: clean(value?.sync) })),
  };
}

const defaultFile = (): string => path.join(dataFolder(), 'device-checks.json');

/** null: there is no file, so nothing was shared. Newest first. */
function readDeviceChecks(file = defaultFile()): DeviceCheck[] | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const { checks } = JSON.parse(text);
    return storedChecks(checks).filter((check) => Date.now() - Date.parse(check.checkedAt) <= MAX_AGE_MS);
  } catch {
    return [];
  }
}

function storedChecks(value: unknown): DeviceCheck[] {
  return Array.isArray(value) ? value.filter((one) => typeof one?.ip === 'string' && typeof one.mac === 'string') : [];
}

/** Adds results; one per device is kept. Returns how many were taken. Throws
 *  when the file cannot be written. */
function saveDeviceChecks(raw: unknown, file = defaultFile()): number {
  const added = (Array.isArray(raw) ? raw : []).map(toDeviceCheck).filter((check) => check !== null);
  const checks = new Map<string, DeviceCheck>();
  for (const check of [...(readDeviceChecks(file) ?? []), ...added].sort((a, b) => a.checkedAt.localeCompare(b.checkedAt))) {
    checks.delete(keyOf(check));
    checks.set(keyOf(check), check);
  }
  writePrivate(file, JSON.stringify({ checks: [...checks.values()].slice(-MAX_KEPT).reverse() }));
  return added.length;
}

function clearDeviceChecks(file = defaultFile()): void {
  fs.rmSync(file, { force: true });
}

module.exports = { readDeviceChecks, saveDeviceChecks, clearDeviceChecks };
