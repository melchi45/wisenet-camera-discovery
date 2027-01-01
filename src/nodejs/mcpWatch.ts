'use strict';

import type { WisenetDevice } from './types/udpDiscovery';
import type { DeviceSummary } from './deviceSummary';
import type { Changes, DeviceChange } from './deviceChanges';
import type { LastDevicesStore } from './lastDevices';

const { randomUUID } = require('crypto');
const { DeviceChanges } = require('./deviceChanges');

const INTERVAL_MS = 60000;
/** list_changes looks again when the last round is older than this. */
const FRESH_MS = 10000;
/** The oldest are dropped. */
const MAX_KEPT = 500;

/** `id` also is the position after this change (`cursor`). */
export type KeptChange = DeviceChange & { id: string };
/** `start`: the position before the first of `changes`. `truncated`: there may
 *  have been older ones that are not known any more. */
export type ChangesSince = { changes: KeptChange[]; start: string; truncated: boolean };

/** `store`: where the devices are kept for the next run; nowhere without it. `onRound`: the answers of each search that could be sent. */
export type McpWatchOptions = { intervalMs?: number; freshMs?: number; maxKept?: number; store?: LastDevicesStore; onRound?: (answers: WisenetDevice[]) => void };

/** Watches the discovered devices for the MCP server (ROADMAP F39), from the
 *  first time somebody asks for changes until stop() or the end of the program. */
class McpWatch {
  /** Changes of another run of this program have another one. */
  private readonly run = randomUUID().slice(0, 8);
  private readonly kept: KeptChange[] = [];
  private readonly listeners = new Set<(change: KeptChange) => void>();
  private readonly devices: Changes;
  private count = 0;
  private round: Promise<void> | null = null;
  /** The round that runs is one of the regular ones. */
  private regular = false;
  private roundEnded = 0;
  private startedAt: string | null = null;
  private stopped = false;
  /** When the last run ended, if its devices are known. */
  private comparedWith: string | null = null;
  /** Of the last round, if it failed. */
  private problem: string | null = null;

  /** `scan`: the answers to one new broadcast. Rejects when it could not be sent. */
  constructor(
    private readonly scan: () => Promise<WisenetDevice[]>,
    describe: (device: WisenetDevice) => DeviceSummary | null,
    private readonly options: McpWatchOptions = {},
  ) {
    this.devices = new DeviceChanges((change: DeviceChange) => this.keep(change), undefined, describe);
  }

  /** False when it was running already. */
  start(): boolean {
    if (this.startedAt !== null) return false;
    this.startedAt = new Date().toISOString();
    const last = this.options.store?.read() ?? null;
    if (last !== null) {
      this.devices.restore(last);
      this.comparedWith = last.savedAt;
    }
    void this.loop();
    return true;
  }

  stop(): void {
    this.stopped = true;
  }

  get status(): { since: string | null; learning: boolean; settling: boolean; comparedWith: string | null; problem: string | null } {
    const { learning, settling } = this.devices;
    return { since: this.startedAt, learning, settling, comparedWith: this.comparedWith, problem: this.problem };
  }

  /** Looks again now, unless that was done just before. Only its answers count,
   *  not who is silent: asking often would make a device "gone" too early (#146). */
  async refresh(): Promise<void> {
    if (this.round !== null || Date.now() - this.roundEnded > (this.options.freshMs ?? FRESH_MS)) await this.look();
  }

  /** The position after the last change. */
  get cursor(): string {
    return this.idOf(this.count);
  }

  /** `cursor`: from an earlier answer. One that is not known gives everything
   *  kept. `notBefore`: in milliseconds, leaves out older changes. */
  after(cursor: string, notBefore = -Infinity): ChangesSince {
    const first = this.count - this.kept.length;
    const [run, position] = cursor.split('-');
    const from = run === this.run && /^\d+$/.test(position ?? '') ? Number(position) : -1;
    const known = from >= first && from <= this.count;
    const missed = this.kept.slice(known ? from - first : 0);
    const changes = missed.filter((change) => Date.parse(change.time) >= notBefore);
    return { changes, start: this.idOf(this.count - changes.length), truncated: !known || changes.length < missed.length };
  }

  all(): KeptChange[] {
    return this.kept.slice();
  }

  /** Returns the function that ends it. */
  subscribe(listener: (change: KeptChange) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private idOf(position: number): string {
    return `${this.run}-${position}`;
  }

  private keep(change: DeviceChange): void {
    this.count += 1;
    const kept = { id: this.idOf(this.count), ...change };
    this.kept.push(kept);
    if (this.kept.length > (this.options.maxKept ?? MAX_KEPT)) this.kept.shift();
    this.listeners.forEach((listener) => listener(kept));
  }

  /** The first rounds without a pause: until they are done, not everything is reported. */
  private async loop(): Promise<void> {
    if (this.stopped) return;
    await this.look(true);
    const pause = this.devices.settling && this.problem === null ? 0 : this.options.intervalMs ?? INTERVAL_MS;
    setTimeout(() => { void this.loop(); }, pause).unref();
  }

  private save(): void {
    const devices = this.devices.current;
    if (devices === null || devices.length === 0) return;
    try {
      this.options.store?.write({ savedAt: new Date().toISOString(), devices });
    } catch {
      // Then the next run learns first, as without a file.
    }
  }

  private look(regular = false): Promise<void> {
    this.regular ||= regular;
    this.round ??= this.scan().then((answers) => {
      answers.forEach((answer) => this.devices.seen(answer));
      this.devices.roundFinished(this.regular);
      this.problem = null;
      this.save();
      this.options.onRound?.(answers);
    }, (error) => {
      this.problem = String(error?.message ?? error);
    }).finally(() => {
      this.round = null;
      this.regular = false;
      this.roundEnded = Date.now();
    });
    return this.round;
  }
}

export type Watch = McpWatch;

module.exports = { McpWatch };
