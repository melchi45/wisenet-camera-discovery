'use strict';

import type { WisenetDevice } from './types/udpDiscovery';
import type { DeviceSummary } from './deviceSummary';

const { summarize } = require('./deviceSummary');

/** An answer is one UDP packet and can get lost, so one silent round says
 *  nothing: a device is gone after this many, and as many rounds at the start
 *  only learn what is there. */
const ROUNDS = 3;

export type DeviceChange = {
  type: 'device.added' | 'device.gone' | 'device.addressChanged';
  time: string;
  device: DeviceSummary;
  previousIp?: string;
};

/** Which devices came, went or got another address, from repeated discovery
 *  rounds (ROADMAP F33). examples/server.ts feeds it. */
class DeviceChanges {
  /** By MAC: the address may change. */
  private readonly known = new Map<string, { device: WisenetDevice; missed: number }>();
  private rounds = 0;

  constructor(
    private readonly onChange: (change: DeviceChange) => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Any answer, also from a round that somebody else started. */
  seen(device: WisenetDevice): void {
    const key = /[1-9a-f]/i.test(device.chMac ?? '') ? device.chMac.toUpperCase() : device.chIP;
    const before = this.known.get(key);
    this.known.set(key, { device, missed: -1 });
    if (this.rounds < ROUNDS) return;
    if (before === undefined) this.report('device.added', device);
    else if (before.device.chIP !== device.chIP) this.report('device.addressChanged', device, before.device.chIP);
  }

  /** After each regular round. Not after one that failed: then this computer's
   *  network is the problem, not the devices. */
  roundFinished(): void {
    if (this.rounds < ROUNDS) this.rounds += 1;
    for (const [key, entry] of this.known) {
      entry.missed += 1;
      if (entry.missed < ROUNDS) continue;
      this.known.delete(key);
      this.report('device.gone', entry.device);
    }
  }

  private report(type: DeviceChange['type'], device: WisenetDevice, previousIp?: string): void {
    this.onChange({ type, time: this.now().toISOString(), device: summarize(device), ...(previousIp === undefined ? {} : { previousIp }) });
  }
}

module.exports = { DeviceChanges };
