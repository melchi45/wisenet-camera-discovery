// Batch device check -- SRS FR-2.15 (ROADMAP F4). DOM-free: which requests go
// to a device, what is kept of the answers, and how many run at once.
// deviceCheckDialog.ts has the dialog and the connection to the native host.

export interface CheckTarget {
  name: string;
  ip: string;
  mac: string;
  port: string;
  protocol: string;
}

export interface HttpAnswer {
  status: number;
  body: string;
}

/** Rejects when the device can't be reached. */
export type DeviceRequest = (target: CheckTarget, uri: string) => Promise<HttpAnswer>;

/** One item of a device that did answer the first request. */
export type Item<T> = { state: 'ok'; value: T } | { state: 'unavailable' } | { state: 'noAnswer' };

export interface StorageState {
  type: string;
  status: string;
  /** Percent; undefined when the device tells no size. */
  used?: number;
}

export interface RecordingSetup {
  /** From 1, as the page counts channels. */
  channels: number[];
  normal: string;
  event: string;
}

export interface ClockState {
  /** Device minus PC. */
  offsetSeconds: number;
  sync: string;
}

/** `value`: a JPEG as data URL. `oldHost`: the native host can't pass pictures on. */
export type Snapshot = Item<string> | { state: 'oldHost' };

/** Never rejects. */
export type TakeSnapshot = (target: CheckTarget) => Promise<Snapshot>;

export interface DeviceReadings {
  model: string;
  firmware: string;
  serial: string;
  storage: Item<StorageState[]>;
  recording: Item<RecordingSetup[]>;
  clock: Item<ClockState>;
  /** Only when asked for. */
  snapshot?: Snapshot;
}

/** `noAccount`: not asked, no password was typed and none is saved. */
export type CheckResult =
  | { state: 'waiting' | 'running' | 'login' | 'locked' | 'stopped' | 'noAccount' }
  | { state: 'unreachable'; detail: string }
  | { state: 'failed'; code: number }
  | { state: 'ok'; readings: DeviceReadings };

export const MAX_PARALLEL = 4;
/** For all requests to one device together, without the snapshot. */
export const DEVICE_TIMEOUT_MS = 10000;
/** Of its own: some cameras need 2.5 s for a picture. */
export const SNAPSHOT_TIMEOUT_MS = 10000;

export const DEVICE_INFO_URI = '/stw-cgi/system.cgi?msubmenu=deviceinfo&action=view';
export const STORAGE_URI = '/stw-cgi/system.cgi?msubmenu=storageinfo&action=view';
export const RECORDING_URI = '/stw-cgi/recording.cgi?msubmenu=general&action=view';
export const DATE_URI = '/stw-cgi/system.cgi?msubmenu=date&action=view';
export const SNAPSHOT_URI = '/stw-cgi/video.cgi?msubmenu=snapshot&action=view';

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
export const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

/** JSON, or the `Key=Value` lines of devices that ignore the Accept header. */
export function parseBody(body: string): Json {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!isObject(parsed)) return {};
    return isObject(parsed.data) ? parsed.data : parsed;
  } catch {
    const lines = body.split(/\r?\n/).map((line) => /^([\w.]+)=(.*)$/.exec(line)).filter((match) => match !== null);
    return Object.fromEntries(lines.map((match) => [match[1], match[2]]));
  }
}

/** Only these fields: the same answer has the account of a network storage. */
export function parseStorage(body: string): StorageState[] | undefined {
  const { Storages: storages } = parseBody(body);
  if (!Array.isArray(storages)) return undefined;
  return storages.filter((storage) => isObject(storage) && storage.Enable === true).map((storage: Json) => {
    const total = Number(storage.TotalSpace);
    const used = Number(storage.UsedSpace);
    return {
      type: text(storage.Type),
      status: text(storage.Status),
      ...(total > 0 && used >= 0 ? { used: Math.round((used / total) * 100) } : {}),
    };
  });
}

/** Channels with the same setup together. */
export function parseRecording(body: string): RecordingSetup[] | undefined {
  const { RecordSetup: setups } = parseBody(body);
  if (!Array.isArray(setups)) return undefined;
  const groups: RecordingSetup[] = [];
  setups.filter(isObject).forEach((setup) => {
    const normal = text(setup.NormalMode);
    const event = text(setup.EventMode);
    const channel = Number(setup.Channel) + 1;
    const group = groups.find((other) => other.normal === normal && other.event === event);
    if (group === undefined) groups.push({ channels: [channel], normal, event });
    else group.channels.push(channel);
  });
  return groups.length === 0 ? undefined : groups;
}

export function parseClock(body: string, pcTime: number): ClockState | undefined {
  const date = parseBody(body);
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})/.exec(text(date.UTCTime));
  if (match === null) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return {
    offsetSeconds: Math.round((Date.UTC(year, month - 1, day, hour, minute, second) - pcTime) / 1000),
    sync: text(date.SyncType),
  };
}

/** `+0:00:03`, `-9:00:00`. */
export function formatOffset(seconds: number): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  const abs = Math.abs(seconds);
  const sign = seconds > 0 ? '+' : seconds < 0 ? '-' : '';
  return `${sign}${Math.floor(abs / 3600)}:${two(Math.floor(abs / 60) % 60)}:${two(abs % 60)}`;
}

class TimeoutError extends Error {}

async function snapshotInTime(target: CheckTarget, takeSnapshot: TakeSnapshot): Promise<Snapshot> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<Snapshot>((resolve) => {
    timer = setTimeout(() => resolve({ state: 'noAnswer' }), SNAPSHOT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([takeSnapshot(target), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

/** The device information first, alone: a wrong password is then tried once
 *  per device, not once per request, because devices lock the account. */
export async function checkDevice(
  target: CheckTarget, request: DeviceRequest, timeoutMs = DEVICE_TIMEOUT_MS, takeSnapshot?: TakeSnapshot,
): Promise<CheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError('timeout')), timeoutMs);
  });
  deadline.catch(() => {}); // nobody may be waiting any more
  const send = (uri: string): Promise<HttpAnswer> => Promise.race([request(target, uri), deadline]);

  const item = async <T>(uri: string, parse: (body: string, pcTime: number) => T | undefined): Promise<Item<T>> => {
    try {
      const sent = Date.now();
      const answer = await send(uri);
      const value = answer.status === 200 ? parse(answer.body, (sent + Date.now()) / 2) : undefined;
      return value === undefined ? { state: 'unavailable' } : { state: 'ok', value };
    } catch {
      return { state: 'noAnswer' };
    }
  };

  try {
    const answer = await send(DEVICE_INFO_URI);
    if (answer.status === 401) return { state: 'login' };
    if (answer.status === 490) return { state: 'locked' };
    const info = answer.status === 200 ? parseBody(answer.body) : {};
    if (text(info.Model) === '') return { state: 'failed', code: answer.status };
    const [storage, recording, clock] = await Promise.all([
      item(STORAGE_URI, parseStorage), item(RECORDING_URI, parseRecording), item(DATE_URI, parseClock),
    ]);
    const readings: DeviceReadings = {
      model: text(info.Model), firmware: text(info.FirmwareVersion), serial: text(info.SerialNumber), storage, recording, clock,
    };
    if (takeSnapshot !== undefined) readings.snapshot = await snapshotInTime(target, takeSnapshot);
    return { state: 'ok', readings };
  } catch (error) {
    return { state: 'unreachable', detail: error instanceof Error && !(error instanceof TimeoutError) ? error.message : '' };
  } finally {
    clearTimeout(timer);
  }
}

/** Checks every target, at most `MAX_PARALLEL` at a time. After an abort no
 *  other device is asked, and what was not finished is `stopped`. */
export async function checkDevices(
  targets: CheckTarget[], request: DeviceRequest, signal: AbortSignal,
  onResult: (target: CheckTarget, result: CheckResult) => void, takeSnapshot?: TakeSnapshot,
): Promise<void> {
  const queue = targets.slice();
  targets.forEach((target) => onResult(target, { state: 'waiting' }));
  const worker = async (): Promise<void> => {
    for (let target = queue.shift(); target !== undefined; target = queue.shift()) {
      if (signal.aborted) {
        onResult(target, { state: 'stopped' });
        continue;
      }
      onResult(target, { state: 'running' });
      const result = await checkDevice(target, request, DEVICE_TIMEOUT_MS, takeSnapshot);
      onResult(target, signal.aborted && result.state !== 'ok' ? { state: 'stopped' } : result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, targets.length) }, worker));
}
