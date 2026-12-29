// Discovery list checks -- SRS FR-2.12 (ROADMAP F3). DOM-free: discovery.ts
// draws the result, tests/unit/discovery-checks.test.js covers the rules.

import { DEFAULT_IP } from '../../nodejs/listProblems';

export interface DeviceReport {
  name: string;
  ip: string;
  mac: string;
}

export interface DeviceFlags {
  /** Not in the previous list, although that list covers this /24. */
  isNew: boolean;
  /** The other devices answering with this IP, as `MAC (name)`. */
  conflictsWith: string[];
  /** Still on the address a device falls back to when no DHCP server answers. */
  isDefaultIp: boolean;
}

export { DEFAULT_IP };

/** Two MACs on one IP count as a conflict only when they answer this close
 *  together. Further apart, the address was simply given to another device. */
const CONFLICT_WINDOW_MS = 60 * 1000;

const MAX_REMEMBERED = 2000;

function normalizeMac(mac: unknown): string {
  const text = String(mac ?? '').trim().toUpperCase().replace(/-/g, ':');
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(text) && text !== '00:00:00:00:00:00' ? text : '';
}

function subnetOf(ip: string): string {
  return ip.split('.').slice(0, 3).join('.');
}

/** A device is its MAC: the IP may change between two lists. */
function deviceKey(device: DeviceReport): string {
  return device.mac !== '' ? device.mac : device.ip;
}

function toReport(value: any): DeviceReport | null {
  if (typeof value !== 'object' || value === null || typeof value.ip !== 'string' || value.ip === '') return null;
  return { name: String(value.name ?? ''), ip: value.ip, mac: normalizeMac(value.mac) };
}

/** Reads a stored list; anything unreadable counts as "no previous list". */
export function parseRememberedDevices(text: string | null): DeviceReport[] {
  try {
    const parsed = JSON.parse(text ?? '[]');
    return Array.isArray(parsed) ? parsed.map(toReport).filter((d): d is DeviceReport => d !== null) : [];
  } catch {
    return [];
  }
}

export class DiscoveryChecks {
  private readonly previousKeys: Set<string>;
  private readonly previousSubnets: Set<string>;
  /** Latest report per device. */
  private readonly seen = new Map<string, DeviceReport>();
  /** ip -> MAC -> its last answer. */
  private readonly answers = new Map<string, Map<string, { name: string; at: number }>>();

  constructor(
    private readonly previous: DeviceReport[],
    private readonly now: () => number = () => Date.now(),
  ) {
    this.previousKeys = new Set(previous.map(deviceKey));
    this.previousSubnets = new Set(previous.map((device) => subnetOf(device.ip)));
  }

  report(raw: DeviceReport): void {
    const device = toReport(raw);
    if (device === null) return;
    this.seen.set(deviceKey(device), device);
    if (device.mac === '') return;

    const at = this.now();
    const macs = this.answers.get(device.ip) ?? new Map<string, { name: string; at: number }>();
    for (const [mac, answer] of macs) {
      if (at - answer.at > CONFLICT_WINDOW_MS) macs.delete(mac);
    }
    macs.set(device.mac, { name: device.name, at });
    this.answers.set(device.ip, macs);
  }

  flags(raw: DeviceReport): DeviceFlags {
    const device = toReport(raw) ?? { name: '', ip: '', mac: '' };
    const others = [...(this.answers.get(device.ip) ?? [])].filter(([mac]) => mac !== device.mac);
    return {
      isNew: this.previousSubnets.has(subnetOf(device.ip)) && !this.previousKeys.has(deviceKey(device)),
      conflictsWith: others.map(([mac, answer]) => (answer.name === '' ? mac : `${mac} (${answer.name})`)),
      isDefaultIp: device.ip === DEFAULT_IP,
    };
  }

  /** Devices of the previous list that have not answered, only in subnets
   *  where something did: on another site's network nothing is "missing". */
  missing(): DeviceReport[] {
    const answered = this.answeredSubnets();
    return this.previous.filter((device) => answered.has(subnetOf(device.ip)) && !this.seen.has(deviceKey(device)));
  }

  /** What to remember for next time: this session's devices, plus the
   *  previous ones of subnets that did not answer now. */
  toRemember(): DeviceReport[] {
    const answered = this.answeredSubnets();
    const elsewhere = this.previous.filter(
      (device) => !answered.has(subnetOf(device.ip)) && !this.seen.has(deviceKey(device)),
    );
    return [...this.seen.values(), ...elsewhere].slice(0, MAX_REMEMBERED);
  }

  private answeredSubnets(): Set<string> {
    return new Set([...this.seen.values()].map((device) => subnetOf(device.ip)));
  }
}
