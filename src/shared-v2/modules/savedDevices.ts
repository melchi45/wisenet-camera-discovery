// Saved devices -- SRS FR-2.13 (ROADMAP F19). DOM-free rules and storage
// format; savedDevicesDialog.ts edits them, discovery.ts lists them.
// Never holds credentials.

export interface SavedDevice {
  name: string;
  ip: string;
  /** '' when unknown (added by hand). */
  mac: string;
  port: string;
  url: string;
  protocol: 'http' | 'https';
  /** Group, e.g. a building or customer; '' for none. */
  site: string;
  note: string;
}

const MAX_SAVED = 5000;
const FILE_KIND = 'wisenet-saved-devices';

export function isIpv4(text: string): boolean {
  const parts = text.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function normalize(value: any): SavedDevice | null {
  if (typeof value !== 'object' || value === null) return null;
  const text = (key: string, max: number): string => (typeof value[key] === 'string' || typeof value[key] === 'number'
    ? String(value[key]).trim().slice(0, max) : '');
  const ip = text('ip', 15);
  if (!isIpv4(ip)) return null;
  const port = text('port', 5);
  // Opened in a tab by the row's web button: nothing but http(s).
  const url = text('url', 500);
  return {
    name: text('name', 100),
    ip,
    mac: text('mac', 17).toUpperCase(),
    port: /^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535 ? port : '',
    url: /^https?:\/\//i.test(url) ? url : '',
    protocol: value.protocol === 'https' ? 'https' : 'http',
    site: text('site', 100),
    note: text('note', 500),
  };
}

/** Same device: same MAC, or same IP when either MAC is unknown. */
export function isSameDevice(a: { ip: string; mac: string }, b: { ip: string; mac: string }): boolean {
  return a.mac !== '' && b.mac !== '' ? a.mac.toUpperCase() === b.mac.toUpperCase() : a.ip === b.ip;
}

export function findSaved(list: SavedDevice[], device: { ip: string; mac: string }): SavedDevice | undefined {
  return list.find((saved) => isSameDevice(saved, device));
}

/** Adds `device`, or replaces the entry for the same device. */
export function upsertSaved(list: SavedDevice[], device: SavedDevice): SavedDevice[] {
  const entry = normalize(device);
  if (entry === null) return list;
  const index = list.findIndex((saved) => isSameDevice(saved, entry));
  return index === -1 ? [...list, entry].slice(0, MAX_SAVED) : list.map((saved, i) => (i === index ? entry : saved));
}

export function removeSaved(list: SavedDevice[], device: { ip: string; mac: string }): SavedDevice[] {
  return list.filter((saved) => !isSameDevice(saved, device));
}

/** Site names in use, sorted. */
export function sitesOf(list: SavedDevice[]): string[] {
  return [...new Set(list.map((saved) => saved.site).filter((site) => site !== ''))].sort((a, b) => a.localeCompare(b));
}

export function serializeSaved(list: SavedDevice[]): string {
  return JSON.stringify({ kind: FILE_KIND, version: 1, devices: list }, null, 2);
}

/** null when `text` is no saved device list; unusable entries are dropped. */
export function parseSaved(text: string | null): SavedDevice[] | null {
  try {
    const parsed = JSON.parse(text ?? 'null');
    if (parsed?.kind !== FILE_KIND || !Array.isArray(parsed.devices)) return null;
    return parsed.devices.reduce((list: SavedDevice[], value: unknown) => {
      const entry = normalize(value);
      return entry === null ? list : upsertSaved(list, entry);
    }, []);
  } catch {
    return null;
  }
}
