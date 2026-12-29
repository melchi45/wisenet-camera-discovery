'use strict';

import type { UDPDiscoveryOptions, WisenetDevice } from './types/udpDiscovery';
import type { DeviceSummary } from './deviceSummary';

const { UDPDiscovery } = require('./udpDiscovery');
const { summarize } = require('./deviceSummary');

const DEFAULT_PORT = 47711;
const CONNECT_TIMEOUT_MS = 3000;
/** A list from an own round is given again for this long. */
const FRESH_MS = 60000;
/** No new broadcast sooner than this, however often it is asked for. */
const MIN_INTERVAL_MS = 10000;

export type FoundDevices = { source: 'browser extension' | 'own broadcast'; note?: string; devices: DeviceSummary[] };

export type McpDevicesOptions = {
  /** Of the extension's local WebSocket discovery server (⚙️ Settings). */
  token?: string;
  port?: number;
  discovery?: UDPDiscoveryOptions;
  /** How long to collect answers to a broadcast. */
  roundMs?: number;
};

/** What a device may say to an AI model: plain fields of limited length.
 *  Anyone on the network can choose a device's name. */
function forModel(device: WisenetDevice): DeviceSummary | null {
  let summary: DeviceSummary;
  try {
    summary = { ...summarize(device), passwordSet: device.noPassword === undefined ? null : device.noPassword === 0 };
  } catch {
    return null; // no usable address
  }
  for (const [key, value] of Object.entries(summary)) {
    // eslint-disable-next-line no-control-regex -- control characters are what it removes
    if (typeof value === 'string') summary[key] = value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ').slice(0, 200);
  }
  return summary;
}

/** Where the MCP server gets its devices (ROADMAP F37). While the browser runs,
 *  its native host owns UDP port 7711 and a second program there would take
 *  answers from it, so the host's local server is asked first. */
class McpDevices {
  private last: { devices: WisenetDevice[]; at: number } | null = null;
  private running: Promise<WisenetDevice[]> | null = null;

  constructor(private readonly options: McpDevicesOptions) {}

  async list(): Promise<FoundDevices> {
    const known = await this.fromExtension(false);
    if (known !== null && known.devices.length > 0) return known;
    // Nothing found yet, or the extension's own discovery is stopped.
    return await this.fromExtension(true) ?? this.own(FRESH_MS);
  }

  async discover(): Promise<FoundDevices> {
    return await this.fromExtension(true) ?? this.own(MIN_INTERVAL_MS);
  }

  private async own(maxAge: number): Promise<FoundDevices> {
    if (this.last === null || Date.now() - this.last.at > maxAge) {
      this.running ??= this.round().finally(() => { this.running = null; });
      this.last = { devices: await this.running, at: Date.now() };
    }
    const note = this.options.token
      ? 'The extension\'s local discovery server did not answer (browser closed, server turned off, or wrong token or port), so this program sent its own broadcast.'
      : 'This program sent its own broadcast. If the browser extension is running, it can take some of the answers: set WISENET_DISCOVERY_TOKEN to use its list instead.';
    return { source: 'own broadcast', note, devices: this.clean(this.last.devices) };
  }

  private round(): Promise<WisenetDevice[]> {
    return new Promise((resolve, reject) => {
      const devices: WisenetDevice[] = [];
      const discovery = new UDPDiscovery({ timeout: this.roundMs, ...this.options.discovery });
      discovery.on('device', (device: WisenetDevice) => devices.push(device));
      discovery.on('error', reject);
      discovery.on('done', () => resolve(devices));
      discovery.start();
    });
  }

  /** null: not available, for whatever reason. */
  private fromExtension(broadcast: boolean): Promise<FoundDevices | null> {
    const { token } = this.options;
    if (!token) return Promise.resolve(null);
    return new Promise((resolve) => {
      const devices = new Map<string, WisenetDevice>();
      // Node.js' own client: the npm package has no dependency.
      const socket = new (globalThis as any).WebSocket(`ws://127.0.0.1:${this.options.port ?? DEFAULT_PORT}/discover?token=${encodeURIComponent(token)}`);
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        socket.onmessage = socket.onclose = socket.onerror = null;
        socket.close();
        resolve(ok ? { source: 'browser extension', devices: this.clean([...devices.values()]) } : null);
      };
      let timer = setTimeout(() => finish(false), CONNECT_TIMEOUT_MS);
      socket.onerror = socket.onclose = () => finish(false);
      socket.onopen = () => {
        clearTimeout(timer);
        // The server first repeats the devices it knows, without saying when that
        // is done. It answers an unknown request after them.
        timer = setTimeout(() => finish(broadcast || devices.size > 0), broadcast ? this.roundMs : CONNECT_TIMEOUT_MS);
        socket.send(JSON.stringify({ type: broadcast ? 'start-discovery' : 'end-of-list' }));
      };
      socket.onmessage = (event: { data: unknown }) => {
        let message: any;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (message?.type === 'device' && typeof message.device?.chIP === 'string') devices.set(message.device.chIP, message.device);
        // To a broadcast an error means that it was not sent.
        else if (message?.type === 'error') finish(!broadcast);
      };
    });
  }

  private get roundMs(): number {
    return this.options.roundMs ?? 5000;
  }

  private clean(devices: WisenetDevice[]): DeviceSummary[] {
    return devices.map(forModel).filter((device): device is DeviceSummary => device !== null);
  }
}

module.exports = { McpDevices };
