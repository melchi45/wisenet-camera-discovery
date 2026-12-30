'use strict';

import type { WisenetDevice } from './types/udpDiscovery';
import type { DeviceSummary } from './deviceSummary';
import type { LastDevice, LastDevices } from './lastDevices';

const { summarize } = require('./deviceSummary');

/** An answer is one UDP packet and can get lost, so one silent round says
 *  nothing: a device is gone after this many, and as many rounds at the start
 *  only learn what is there. */
const ROUNDS = 3;

/** Told by every answer. */
const NETWORK_FIELDS = ['subnetMask', 'gateway'];
/** Complete in an extended answer only: a plain one can have another name and
 *  no HTTPS port for the same device. */
const DETAIL_FIELDS = ['name', 'protocol', 'httpPort', 'httpsPort', 'passwordSet'];

export const CHANGE_TYPES = ['device.added', 'device.gone', 'device.addressChanged', 'device.changed'] as const;

export type FieldChange = { field: string; from: unknown; to: unknown };

export type DeviceChange = {
  type: typeof CHANGE_TYPES[number];
  /** When it was noticed. */
  time: string;
  /** It happened after this time, while nothing was watching. */
  after?: string;
  device: DeviceSummary;
  previousIp?: string;
  /** Everything but the address. Also when that changed at the same time. */
  changes?: FieldChange[];
};

/** `restored`: known from the last run, and not seen in this one yet. */
type Known = { device: DeviceSummary; extended: boolean; missed: number; restored?: boolean };

/** Which devices came, went, got another address or other settings, from
 *  repeated discovery rounds (ROADMAP F33, F39). examples/server.ts and
 *  mcpWatch.ts feed it. */
class DeviceChanges {
  /** By MAC: the address may change. A serial number is in no answer. */
  private readonly known = new Map<string, Known>();
  private rounds = 0;
  /** When the last run ended; null without one to compare with. */
  private lastRun: string | null = null;
  /** A device of the last run answered, so this is the same network. */
  private sameNetwork = false;
  /** New devices, until that is known. */
  private waiting: DeviceSummary[] = [];

  /** `describe`: what is told about a device; null for one to leave out. */
  constructor(
    private readonly onChange: (change: DeviceChange) => void,
    private readonly now: () => Date = () => new Date(),
    private readonly describe: (device: WisenetDevice) => DeviceSummary | null = summarize,
  ) {}

  /** Still finding out what is there: nothing is reported as added or changed. */
  get learning(): boolean {
    return this.lastRun === null && this.settling;
  }

  /** The first rounds, in which a device's answer can still be missing. */
  get settling(): boolean {
    return this.rounds < ROUNDS;
  }

  /** Before the first round: compares with these instead of learning first. */
  restore({ savedAt, devices }: LastDevices): void {
    this.lastRun = savedAt;
    for (const { key, device, extended } of devices) this.known.set(key, { device, extended, missed: 0, restored: true });
  }

  /** For `restore()` in the next run; null while it is not complete. */
  get current(): LastDevice[] | null {
    if (this.settling) return null;
    return [...this.known].map(([key, { device, extended }]) => ({ key, device, extended }));
  }

  /** Any answer, also from a round that somebody else started. */
  seen(answer: WisenetDevice): void {
    const key = /[1-9a-f]/i.test(answer.chMac ?? '') ? answer.chMac.toUpperCase() : answer.chIP;
    let device = this.describe(answer);
    if (device === null) return;
    const extended = answer.nHttpsPort !== undefined;
    const before = this.known.get(key);
    if (before !== undefined && before.extended && !extended) device = withDetails(device, before.device);
    this.known.set(key, { device, extended: extended || before?.extended === true, missed: -1 });
    if (this.learning) return;
    if (before === undefined) {
      if (!this.settling) this.report('device.added', device);
      else if (this.sameNetwork) this.report('device.added', device, this.whileOff());
      else this.waiting.push(device);
      return;
    }
    const since = before.restored ? this.whileOff() : {};
    if (before.restored && !this.sameNetwork) {
      this.sameNetwork = true;
      this.waiting.splice(0).forEach((added) => this.report('device.added', added, since));
    }
    const fields = before.extended === extended ? [...DETAIL_FIELDS, ...NETWORK_FIELDS] : NETWORK_FIELDS;
    const old = before.device;
    const changes = fields
      .filter((field) => old[field] !== device![field] && (old[field] ?? null) !== null && (device![field] ?? null) !== null)
      .map((field) => ({ field, from: old[field], to: device![field] }));
    const more = changes.length === 0 ? since : { ...since, changes };
    if (old.ip !== device.ip) this.report('device.addressChanged', device, { previousIp: String(old.ip), ...more });
    else if (changes.length > 0) this.report('device.changed', device, more);
  }

  /** After each round. Who is silent counts in a `regular` one only, because the
   *  time until "gone" is a number of rounds. Not after one that failed: then this computer's
   *  network is the problem, not the devices. */
  roundFinished(regular = true): void {
    if (regular && this.settling) this.rounds += 1;
    for (const [key, entry] of this.known) {
      if (regular || entry.missed < 0) entry.missed += 1;
      if (entry.missed < ROUNDS) continue;
      this.known.delete(key);
      // None of the last run's devices: another network, where these never were.
      if (entry.restored && !this.sameNetwork) continue;
      this.report('device.gone', entry.device, entry.restored ? this.whileOff() : {});
    }
    if (!this.settling) this.waiting = [];
  }

  private whileOff(): Partial<DeviceChange> {
    return this.lastRun === null ? {} : { after: this.lastRun };
  }

  private report(type: DeviceChange['type'], device: DeviceSummary, more: Partial<DeviceChange> = {}): void {
    this.onChange({ type, time: this.now().toISOString(), device, ...more });
  }
}

/** A plain answer, completed with what an extended one told earlier. */
function withDetails(plain: DeviceSummary, known: DeviceSummary): DeviceSummary {
  const details = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, known[field]]));
  return { ...plain, ...details, url: String(known.url).replace(String(known.ip), String(plain.ip)) };
}

export type Changes = DeviceChanges;

module.exports = { DeviceChanges, CHANGE_TYPES };
