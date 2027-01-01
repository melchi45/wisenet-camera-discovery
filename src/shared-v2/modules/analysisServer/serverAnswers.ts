// Analysis server (docs/video-analysis/ FR-11): what `loitering_tracking` answers,
// checked. Another program sends it: nothing in it is trusted. DOM-free.

export interface ServerCamera {
  id: string;
  name: string;
  /** IP address or host name; empty when the server knows none. */
  address: string;
  isOnline: boolean;
}

export interface ServerAlert {
  id: string;
  cameraId: string;
  /** LOITERING, until the server has others. */
  type: string;
  zone: string;
  seconds: number;
  /** The server's clock. */
  at: number;
}

const MAX_TEXT = 100;
const MAX_LISTED = 1000;
const MAX_SEEN = 5000;

const text = (value: unknown): string => (typeof value === 'string' ? value.slice(0, MAX_TEXT) : '');

/** "http://host:port" of what was typed, or null. Without a scheme it is http. */
export function serverAddress(typed: string): string | null {
  const trimmed = typed.trim();
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    return /^https?:$/.test(url.protocol) && url.username === '' && url.password === '' ? url.origin : null;
  } catch {
    return null;
  }
}

function hostOf(rtspUrl: unknown): string {
  try {
    // Only http and the like have a host for URL.
    return new URL(String(rtspUrl).replace(/^rtsps?:/i, 'http:')).hostname.slice(0, MAX_TEXT);
  } catch {
    return '';
  }
}

/** Of `{ success, data: [...] }`. */
function rowsOf(answer: unknown): any[] {
  const data = (answer as any)?.data;
  if (!Array.isArray(data)) throw new Error('not an analysis server');
  return data.slice(0, MAX_LISTED).filter((row) => typeof row?.id === 'string');
}

export const camerasOf = (answer: unknown): ServerCamera[] => rowsOf(answer).map((row) => ({
  id: row.id, name: text(row.name), address: text(row.ip) || hostOf(row.rtspUrl), isOnline: row.status === 'live' || row.status === 'streaming',
}));

export const alertsOf = (answer: unknown): ServerAlert[] => rowsOf(answer).flatMap((row) => {
  const at = new Date(row.timestamp ?? NaN).getTime();
  return Number.isNaN(at) ? [] : [{ id: row.id, cameraId: text(row.cameraId), type: text(row.type), zone: text(row.zoneName), seconds: Number.isFinite(row.dwellTime) ? Math.round(row.dwellTime) : 0, at }];
});

/** Tells which alerts are new. Those of the first answer are old ones. */
export class NewAlerts {
  private seen: Set<string> | null = null;

  /** Oldest first. */
  take(alerts: readonly ServerAlert[]): ServerAlert[] {
    const known = this.seen;
    const found = known === null ? [] : alerts.filter(({ id }) => !known.has(id)).sort((a, b) => a.at - b.at);
    this.seen = new Set([...(known ?? []), ...alerts.map(({ id }) => id)].slice(-MAX_SEEN));
    return found;
  }
}
