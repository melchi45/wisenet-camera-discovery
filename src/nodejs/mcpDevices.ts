'use strict';

import type { UDPDiscoveryOptions, WisenetDevice } from './types/udpDiscovery';
import type { DeviceSummary } from './deviceSummary';
import type { ListProblem } from './listProblems';
import type { LocalServer } from './localServerFile';

const { UDPDiscovery } = require('./udpDiscovery');
const { summarize } = require('./deviceSummary');
const { listProblems } = require('./listProblems');

const DEFAULT_PORT = 47711;
const CONNECT_TIMEOUT_MS = 3000;
/** A list from an own round is given again for this long. */
const FRESH_MS = 60000;
/** No new broadcast sooner than this, however often it is asked for. */
const MIN_INTERVAL_MS = 10000;
/** A search that got no broadcast of its own is repeated this often. */
const RETRIES = 2;
/** Longer than the extension's limit between two broadcasts (2 seconds), and no
 *  part of the 5 seconds of a round: another program that searches round after
 *  round would be met at the same moment again. */
const RETRY_PAUSE_MS = 2500;

export type FoundDevices = { source: 'browser extension' | 'own broadcast'; note?: string; devices: DeviceSummary[] };

export type FoundProblems = { answered: number; problems: ListProblem[] };

export type McpDevicesOptions = {
  /** Of the extension's local WebSocket discovery server (⚙️ Settings). */
  token?: string;
  port?: number;
  /** Asked before each use when there is no `token`: the browser can start later, or change it. */
  localServer?: () => LocalServer | null;
  discovery?: UDPDiscoveryOptions;
  /** How long to collect answers to a broadcast. */
  roundMs?: number;
  retryPauseMs?: number;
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

/** One entry per MAC address, the newest: the extension's list keeps the old
 *  address of a device that got another one. */
function newestOnly(devices: WisenetDevice[]): WisenetDevice[] {
  const newest = new Map<string, WisenetDevice>();
  for (const device of devices) newest.set(/[1-9a-f]/i.test(device.chMac ?? '') ? device.chMac.toUpperCase() : device.chIP, device);
  return [...newest.values()];
}

/** `answers`: to one broadcast. */
function problemsIn(answers: WisenetDevice[]): FoundProblems {
  const devices = newestOnly(answers).flatMap((answer) => {
    const device = forModel(answer);
    return device === null ? [] : [{ ...device, outsideSubnet: answer.outsideSubnet }];
  });
  return { answered: devices.length, problems: listProblems(devices) };
}

/** The answers to a broadcast of its own. `search` gives null when the extension
 *  sent none, because another one was sent just before: that says nothing about
 *  the devices, and the answers to the other one can have come already. */
async function untilSent(search: () => Promise<WisenetDevice[] | null>, pauseMs = RETRY_PAUSE_MS): Promise<WisenetDevice[]> {
  for (let retry = 0; ; retry++) {
    const answers = await search();
    if (answers !== null) return answers;
    if (retry === RETRIES) throw new Error('the extension sent no broadcast, because another one was sent just before');
    await new Promise((resolve) => { setTimeout(resolve, pauseMs); });
  }
}

/** Where the MCP server gets its devices (ROADMAP F37). While the browser runs,
 *  its native host owns UDP port 7711 and a second program there would take
 *  answers from it, so the host's local server is asked first. */
class McpDevices {
  private last: { devices: WisenetDevice[]; at: number } | null = null;
  private checked: { found: Promise<FoundProblems>; at: number } | null = null;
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

  /** Problems among the devices that answer now, not among those known from
   *  earlier. Asked again soon, it gives the same answer. */
  problems(): Promise<FoundProblems> {
    if (this.checked === null || Date.now() - this.checked.at > MIN_INTERVAL_MS) {
      const found = this.scan().then(problemsIn);
      found.catch(() => { this.checked = null; });
      this.checked = { found, at: Date.now() };
    }
    return this.checked.found;
  }

  /** Only the answers to a new broadcast, for McpWatch. Rejects when none could
   *  be sent, which says nothing about the devices. */
  scan(): Promise<WisenetDevice[]> {
    return untilSent(async () => {
      let sent = true;
      const devices = await this.answersFromExtension(true, (wasSent) => { sent = wasSent; });
      if (devices === null) return this.sharedRound();
      return sent ? devices : null;
    }, this.options.retryPauseMs);
  }

  private server(): LocalServer | null {
    const { token, port = DEFAULT_PORT, localServer } = this.options;
    return token ? { token, port } : localServer?.() ?? null;
  }

  private sharedRound(): Promise<WisenetDevice[]> {
    this.running ??= this.round().finally(() => { this.running = null; });
    return this.running;
  }

  private async own(maxAge: number): Promise<FoundDevices> {
    if (this.last === null || Date.now() - this.last.at > maxAge) {
      this.last = { devices: await this.sharedRound(), at: Date.now() };
    }
    const note = this.server() !== null
      ? 'The extension\'s local discovery server did not answer (browser closed, server turned off, or wrong token or port), so this program sent its own broadcast.'
      : 'This program sent its own broadcast. If the browser extension is running, it can take some of the answers: turn on its local discovery server (Settings) to use its list instead.';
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

  private async fromExtension(broadcast: boolean): Promise<FoundDevices | null> {
    const devices = await this.answersFromExtension(broadcast);
    return devices === null ? null : { source: 'browser extension', devices: this.clean(newestOnly(devices)) };
  }

  /** null: not available, for whatever reason. With `onlyNew`, the devices that
   *  the extension knew before the broadcast are left out; it is told whether
   *  there was one. */
  private answersFromExtension(broadcast: boolean, onlyNew?: (sent: boolean) => void): Promise<WisenetDevice[] | null> {
    const server = this.server();
    if (server === null) return Promise.resolve(null);
    return new Promise((resolve) => {
      const devices = new Map<string, WisenetDevice>();
      let sent = false;
      // Node.js' own client: the npm package has no dependency.
      const socket = new (globalThis as any).WebSocket(`ws://127.0.0.1:${server.port}/discover?token=${encodeURIComponent(server.token)}`);
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        socket.onmessage = socket.onclose = socket.onerror = null;
        socket.close();
        if (ok) onlyNew?.(sent);
        resolve(ok ? [...devices.values()] : null);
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
        if (message?.type === 'device' && typeof message.device?.chIP === 'string') {
          const key = `${message.device.chIP} ${message.device.chMac}`; // two devices can have one address
          devices.delete(key); // the newest last
          devices.set(key, message.device);
        } else if (message?.type === 'sent') {
          sent = true;
          if (onlyNew !== undefined) devices.clear();
        }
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

module.exports = { McpDevices, forModel, newestOnly, problemsIn, untilSent };
