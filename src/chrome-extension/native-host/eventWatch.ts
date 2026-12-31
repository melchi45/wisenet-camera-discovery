// Event alerts with the window closed (ROADMAP F12, docs/event-alerts/):
// asks each chosen camera for its event status every few seconds and tells
// what began. The account comes encrypted and is decrypted here only.
//
// A wrong account must never be tried again: the device counts attempts and
// locks. So 'refused' and 'locked' end a camera's watch until it is started anew.

export interface Answer { status?: number; headers: Record<string, any>; body: string }
export interface Account { username: string; password: string }
/** `account`: the encrypted text of accountVault.ts. */
export interface WatchedCamera { mac: string; url: string; account: string }
export type WatchState = 'watching' | 'noAnswer' | 'unsupported' | 'refused' | 'locked' | 'unreadable';
/** `channel` from 1, null for the device itself. */
export interface CameraEvent { name: string; channel: number | null }

export interface Tools {
  get(url: string, headers: Record<string, string>): Promise<Answer>;
  decrypt(mac: string, account: string): Account;
  /** The Authorization header; `count` is how often this challenge was used. */
  authorize(uri: string, account: Account, challenge: Record<string, string>, count: number): string;
  parseChallenge(header: string): Record<string, string>;
  tell(message: { type: 'cameraEvent'; mac: string; event: CameraEvent } | { type: 'eventWatchState'; mac: string; state: WatchState }): void;
}

const URI = '/stw-cgi/eventstatus.cgi?msubmenu=eventstatus&action=check';
const INTERVAL_MS = 3000;
const RETRY_MS = 30000;
export const MAX_CAMERAS = 16;

/** What is on or off now, by event. Lines such as `Channel.0.MotionDetection=True`
 *  and `AlarmInput.1=False`; parts of an event (`….DefinedArea.1.…`) count for the
 *  event. Outputs and the state of the system are left out. Null: no event status. */
export function eventsIn(body: string): Map<string, CameraEvent & { isOn: boolean }> | null {
  const events = new Map<string, CameraEvent & { isOn: boolean }>();
  let isStatus = false;
  for (const line of body.split(/\r?\n/)) {
    const match = /^([\w.-]+)=(true|false)\s*$/i.exec(line);
    if (match === null) continue;
    isStatus = true;
    const isOn = match[2].toLowerCase() === 'true';
    const parts = match[1].split('.');
    let event: CameraEvent;
    if (parts[0] === 'Channel' && /^\d+$/.test(parts[1] ?? '') && parts.length > 2) {
      const names = parts.slice(2);
      const number = names.findIndex((part) => /^\d+$/.test(part));
      event = { name: (number > 0 ? names.slice(0, Math.max(1, number - 1)) : names).join('.'), channel: Number(parts[1]) + 1 };
    } else if (parts[0] === 'AlarmInput' && parts.length === 2) {
      event = { name: match[1], channel: null };
    } else continue;
    const key = `${event.channel}/${event.name}`;
    events.set(key, { ...event, isOn: isOn || events.get(key)?.isOn === true });
  }
  return isStatus ? events : null;
}

class CameraWatch {
  private timer: NodeJS.Timeout | undefined;
  private isStopped = false;
  private challenge: Record<string, string> | null = null;
  private count = 0;
  /** What was on the last time. Null before the first answer, which tells nothing. */
  private on: Set<string> | null = null;
  private state: WatchState | null = null;

  constructor(readonly camera: WatchedCamera, private readonly tools: Tools, private readonly interval: number, private readonly retry: number) {
    void this.run();
  }

  stop(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  private async run(): Promise<void> {
    let state: WatchState;
    try {
      state = await this.look();
    } catch {
      state = 'noAnswer';
    }
    if (this.isStopped) return;
    if (state !== this.state) {
      this.state = state;
      this.tools.tell({ type: 'eventWatchState', mac: this.camera.mac, state });
    }
    if (state === 'refused' || state === 'locked' || state === 'unreadable') return;
    this.timer = setTimeout(() => void this.run(), state === 'watching' ? this.interval : this.retry);
  }

  private async look(): Promise<WatchState> {
    let account: Account;
    try {
      account = this.tools.decrypt(this.camera.mac, this.camera.account);
    } catch {
      return 'unreadable';
    }
    let answer = await this.ask(account);
    if (answer.status === 401) {
      // No challenge yet, or its time is over: once with a new one.
      const header = String(answer.headers['www-authenticate'] ?? '');
      this.challenge = null;
      if (!/^digest/i.test(header)) return 'unsupported'; // never the password itself, as Basic would send it
      if (this.isStopped) return 'noAnswer';
      this.challenge = this.tools.parseChallenge(header);
      this.count = 0;
      answer = await this.ask(account);
      if (answer.status === 401) return 'refused';
    }
    if (answer.status === 490) return 'locked';
    const events = answer.status === 200 ? eventsIn(answer.body) : null;
    if (events === null) return 'unsupported';
    if (this.isStopped) return 'watching';
    const before = this.on;
    this.on = new Set([...events].filter(([, event]) => event.isOn).map(([key]) => key));
    if (before !== null) {
      for (const key of this.on) {
        const { name, channel } = events.get(key)!;
        if (!before.has(key)) this.tools.tell({ type: 'cameraEvent', mac: this.camera.mac, event: { name, channel } });
      }
    }
    return 'watching';
  }

  private ask(account: Account): Promise<Answer> {
    const headers: Record<string, string> = {};
    if (this.challenge !== null) headers.Authorization = this.tools.authorize(URI, account, this.challenge, ++this.count);
    return this.tools.get(this.camera.url + URI, headers);
  }
}

export class EventWatch {
  private readonly watches = new Map<string, CameraWatch>();

  constructor(private readonly tools: Tools, private readonly interval = INTERVAL_MS, private readonly retry = RETRY_MS) {}

  /** These cameras from now on. One that is watched already goes on as it is. */
  set(cameras: unknown): void {
    const wanted = new Map<string, WatchedCamera>();
    for (const camera of Array.isArray(cameras) ? cameras.slice(0, MAX_CAMERAS) : []) {
      if (typeof camera?.mac !== 'string' || typeof camera.url !== 'string' || typeof camera.account !== 'string') continue;
      wanted.set(camera.mac, { mac: camera.mac, url: camera.url, account: camera.account });
    }
    for (const [mac, watch] of this.watches) {
      const camera = wanted.get(mac);
      if (camera !== undefined && camera.url === watch.camera.url && camera.account === watch.camera.account) wanted.delete(mac);
      else {
        watch.stop();
        this.watches.delete(mac);
      }
    }
    for (const [mac, camera] of wanted) this.watches.set(mac, new CameraWatch(camera, this.tools, this.interval, this.retry));
  }

  stop(): void {
    this.set([]);
  }
}
