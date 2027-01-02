// Time-lapse (docs/time-lapse/): takes a picture of each chosen camera at set intervals,
// also with the window closed, and keeps them as JPEG files by day. The page makes the
// video (timeLapseVideo.ts). Only new files are written, and nothing is ever deleted.

import fs from 'fs';
import path from 'path';

import { CameraSession, type NoSession, type SessionTools } from './cameraSession';
import { checkFolder } from './recordingFiles';

/** `channel`: from 1. */
export interface LapseCamera { mac: string; url: string; account: string; channel: number }
/** `from`, `to`: "08:00", the PC's time; the same twice is the whole day. */
export interface LapseSettings { folder: string; seconds: number; from: string; to: string }
export type LapseState = 'taking' | 'waiting' | 'noAnswer' | 'diskFull' | 'failed' | NoSession;

export interface LapseTools extends SessionTools {
  /** `at`: when the picture was taken. `reason`: of 'failed'. */
  tell(message: { type: 'timeLapseState'; mac: string; state: LapseState; at?: number; reason?: string }): void;
}

/** `body` of the answer is in base64. */
const URI = '/stw-cgi/video.cgi?msubmenu=snapshot&action=view';
export const MAX_CAMERAS = 16;
const MIN_SECONDS = 10;
const MAX_SECONDS = 86_400;
const MIN_FREE = 1024 ** 3;
const RETRY_MS = 60_000;
const MAX_PICTURE = 16 * 1024 ** 2;

const LAPSE = /^timelapse_([0-9A-F]{12})_ch(\d{1,2})$/;
const DAY = /^\d{4}-\d\d-\d\d$/;
const PICTURE = /^\d{6}\.jpg$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const two = (value: number): string => String(value).padStart(2, '0');
const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function isInHours({ from, to }: Pick<LapseSettings, 'from' | 'to'>, at: Date): boolean {
  const [start, end, now] = [minutesOf(from), minutesOf(to), at.getHours() * 60 + at.getMinutes()];
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** The next whole interval of the PC's clock, so that the times are the same after a restart. */
export function nextAt(now: number, seconds: number): number {
  const shift = new Date(now).getTimezoneOffset() * 60_000;
  return (Math.floor((now - shift) / (seconds * 1000)) + 1) * seconds * 1000 + shift;
}

const isPicture = (data: Buffer): boolean => data.length > 4 && data.length <= MAX_PICTURE && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;

class CameraLapse {
  private timer: NodeJS.Timeout | undefined;
  private readonly session: CameraSession;
  private state: LapseState | null = null;

  constructor(readonly camera: LapseCamera, private readonly settings: LapseSettings, private readonly tools: LapseTools, private readonly retry: number) {
    this.session = new CameraSession(camera, tools);
    void this.run(Date.now()); // at once, to see that it works
  }

  stop(): void {
    this.session.isStopped = true;
    clearTimeout(this.timer);
  }

  /** `due`: a timer can be a little early. */
  private async run(due: number): Promise<void> {
    const at = Math.max(due, Date.now());
    let state: LapseState;
    let reason = '';
    try {
      state = isInHours(this.settings, new Date(at)) ? await this.take(at) : 'waiting';
    } catch (error: any) {
      [state, reason] = error instanceof WriteError ? ['failed', error.message] : ['noAnswer', ''];
    }
    if (this.session.isStopped) return;
    if (state !== this.state || state === 'taking') this.tools.tell({ type: 'timeLapseState', mac: this.camera.mac, state, ...(state === 'taking' ? { at } : {}), ...(reason === '' ? {} : { reason }) });
    this.state = state;
    if (state === 'refused' || state === 'locked' || state === 'unreadable') return;
    const now = Date.now();
    const next = nextAt(now, this.settings.seconds);
    const again = state === 'noAnswer' ? Math.min(next, now + this.retry) : next;
    this.timer = setTimeout(() => void this.run(again), again - now);
  }

  private async take(at: number): Promise<LapseState> {
    const { camera: { channel, mac }, settings } = this;
    const answer = await this.session.get(URI + (channel > 1 ? `&Channel=${channel - 1}` : ''));
    if (typeof answer === 'string') return answer;
    const data = Buffer.from(answer.body, 'base64');
    if (answer.status !== 200 || !isPicture(data)) return 'unsupported';
    if (this.session.isStopped) return 'waiting';
    const time = new Date(at);
    const day = `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;
    const folder = path.join(settings.folder, `timelapse_${mac.replace(/:/g, '')}_ch${channel}`, day);
    try {
      await fs.promises.mkdir(folder, { recursive: true });
      const { bavail, bsize } = await fs.promises.statfs(folder);
      if (bavail * bsize < MIN_FREE) return 'diskFull';
      await write(path.join(folder, `${two(time.getHours())}${two(time.getMinutes())}${two(time.getSeconds())}.jpg`), data);
    } catch (error: any) {
      throw new WriteError(String(error?.message ?? error));
    }
    return 'taking';
  }
}

class WriteError extends Error {}

/** Complete or not at all. Never over a file that is there: another browser took it, or the clock was set back. */
async function write(file: string, data: Buffer): Promise<void> {
  const part = `${file}.${process.pid}.part`;
  try {
    await fs.promises.writeFile(part, data, { flag: 'wx' });
    if (await fs.promises.lstat(file).then(() => false, () => true)) await fs.promises.rename(part, file);
  } finally {
    await fs.promises.rm(part, { force: true });
  }
}

export class TimeLapse {
  private readonly lapses = new Map<string, CameraLapse>();
  private settings = '';

  constructor(private readonly tools: LapseTools, private readonly minSeconds = MIN_SECONDS, private readonly retry = RETRY_MS) {}

  /** These cameras with these settings from now on. One that goes on unchanged is left alone. */
  set(cameras: unknown, { folder, seconds, from, to }: { [Name in keyof LapseSettings]?: unknown }): void {
    const wanted = new Map<string, LapseCamera>();
    for (const camera of Array.isArray(cameras) ? cameras.slice(0, MAX_CAMERAS) : []) {
      if (typeof camera?.mac !== 'string' || !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(camera.mac) || typeof camera.url !== 'string' || typeof camera.account !== 'string') continue;
      const channel = Number(camera.channel);
      wanted.set(camera.mac, { mac: camera.mac, url: camera.url, account: camera.account, channel: Number.isInteger(channel) && channel >= 1 && channel <= 99 ? channel : 1 });
    }
    try {
      if (wanted.size > 0) checkFolder(folder);
    } catch (error: any) {
      for (const mac of wanted.keys()) this.tools.tell({ type: 'timeLapseState', mac, state: 'failed', reason: error.message });
      wanted.clear();
    }
    const settings: LapseSettings = {
      folder: String(folder), seconds: Math.min(MAX_SECONDS, Math.max(this.minSeconds, Number(seconds) || 60)),
      from: typeof from === 'string' && TIME.test(from) ? from : '00:00', to: typeof to === 'string' && TIME.test(to) ? to : '00:00',
    };
    const isSame = JSON.stringify(settings) === this.settings;
    this.settings = JSON.stringify(settings);
    for (const [mac, lapse] of this.lapses) {
      if (isSame && JSON.stringify(wanted.get(mac)) === JSON.stringify(lapse.camera)) wanted.delete(mac);
      else {
        lapse.stop();
        this.lapses.delete(mac);
      }
    }
    for (const [mac, camera] of wanted) this.lapses.set(mac, new CameraLapse(camera, settings, this.tools, this.retry));
  }

  stop(): void {
    this.set([], {});
  }
}

// ---- For the page: what there is, and the pictures (recordingLibrary.ts gives them out) ----

/** `days`: with pictures, in order. */
export interface Lapse { id: string; mac: string; channel: number; folder: string; days: { day: string; count: number }[] }

const known = new Map<string, string>();
let counter = 0;

const picturesIn = async (folder: string): Promise<string[]> => (await fs.promises.readdir(folder).catch(() => [] as string[])).filter((name) => PICTURE.test(name)).sort();

export async function listLapses(root: unknown): Promise<Lapse[]> {
  const folder = path.resolve(checkFolder(root));
  const lapses: Lapse[] = [];
  known.clear();
  for (const entry of await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) {
    const match = entry.isDirectory() ? LAPSE.exec(entry.name) : null; // a link is none
    if (match === null) continue;
    const own = path.join(folder, entry.name);
    const names = (await fs.promises.readdir(own, { withFileTypes: true })).filter((day) => day.isDirectory() && DAY.test(day.name)).map(({ name }) => name).sort();
    const days: Lapse['days'] = [];
    for (const day of names) {
      const count = (await picturesIn(path.join(own, day))).length;
      if (count > 0) days.push({ day, count });
    }
    if (days.length === 0) continue;
    const id = `lapse${++counter}`;
    known.set(id, own);
    lapses.push({ id, mac: match[1].match(/../g)!.join(':'), channel: Number(match[2]), folder: own, days });
  }
  return lapses;
}

/** `<id>/<day>`: the names of its pictures. `<id>/<day>/<name>`: one of them. Null for anything else. */
export async function lapseFile(id: string, day: string, name: string | undefined): Promise<string[] | { file: string; type: string } | null> {
  const own = known.get(id);
  if (own === undefined || !DAY.test(day)) return null;
  if (name === undefined) return picturesIn(path.join(own, day));
  return PICTURE.test(name) ? { file: path.join(own, day, name), type: 'image/jpeg' } : null;
}
