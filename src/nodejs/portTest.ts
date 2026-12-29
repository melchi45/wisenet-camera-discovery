'use strict';

import type { DeviceSummary } from './deviceSummary';

// Do a device's ports answer, and how fast? For the native host's `tcpProbe`
// command ("Test network", window-ui SRS FR-2.16) and the MCP tool
// test_connection (docs/mcp-server.md MCP-6). Connects and closes at once;
// nothing is sent.

const net = require('net');

const TIMEOUT_MS = 3000;
const TRIES = 3;
/** The MCP tool gives the same answer again for this long. */
const FRESH_MS = 10000;

export type PortState = 'open' | 'closed' | 'noAnswer';
export type PortAnswer = { port: number; state: PortState; ms?: number };
export type ConnectionTest = { testedAt: string; ports: (PortAnswer & { name: string })[] };

/** A literal private, loopback or link-local address; no host name. */
function isPrivateAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  // Loopback, link-local, unique local (fc00::/7).
  return version === 6 && /^(::1$|fe80:|fc|fd)/i.test(address);
}

function connectOnce(host: string, port: number): Promise<{ state: PortState; ms?: number }> {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const probe = net.connect({ host, port });
    const finish = (state: PortState) => {
      clearTimeout(timer);
      probe.destroy();
      resolve(state === 'open' ? { state, ms: Number(process.hrtime.bigint() - started) / 1e6 } : { state });
    };
    const timer = setTimeout(() => finish('noAnswer'), TIMEOUT_MS);
    probe.once('connect', () => finish('open'));
    probe.once('error', (err: NodeJS.ErrnoException) => finish(err.code === 'ECONNREFUSED' ? 'closed' : 'noAnswer'));
  });
}

/** An open port is tried again: the first connection includes finding the
 *  device's MAC address (ARP), so the middle time is reported. */
async function probePort(host: string, port: number): Promise<PortAnswer> {
  const first = await connectOnce(host, port);
  if (first.state !== 'open') return { port, state: first.state };
  const times = [first.ms!];
  for (let i = 1; i < TRIES; i++) {
    const next = await connectOnce(host, port);
    if (next.ms !== undefined) times.push(next.ms);
  }
  times.sort((a, b) => a - b);
  return { port, state: 'open', ms: Math.round(times[Math.floor(times.length / 2)] * 10) / 10 };
}

/** The ports that the device told, else the usual ones. */
function portsOf(device: DeviceSummary): { name: string; port: number }[] {
  const rtsp = /^rtsp:\/\/[^/]*:(\d+)\//.exec(String(device.rtspUrl ?? ''))?.[1];
  return [
    { name: 'HTTP', port: Number(device.httpPort) || 80 },
    { name: 'HTTPS', port: Number(device.httpsPort) || 443 },
    { name: 'RTSP', port: Number(rtsp) || 554 },
  ].filter(({ port }) => port <= 65535);
}

/** By address and ports. For all clients of this process, so that several AI
 *  sessions together do not test a device more often. */
const recent = new Map<string, { test: Promise<ConnectionTest>; at: number }>();

/** `device`: a discovered one. Asked again soon, it gives the same answer. */
function testConnection(device: DeviceSummary): Promise<ConnectionTest> {
  const address = String(device.ip);
  if (!isPrivateAddress(address)) return Promise.reject(new Error('Only devices with a private IP address can be tested.'));
  const now = Date.now();
  for (const [key, { at }] of recent) if (now - at > FRESH_MS) recent.delete(key);

  const ports = portsOf(device);
  const key = [address, ...ports.map(({ port }) => port)].join(' ');
  const entry = recent.get(key) ?? {
    at: now,
    test: Promise.all(ports.map(async ({ name, port }) => ({ name, ...await probePort(address, port) })))
      .then((answers) => ({ testedAt: new Date(now).toISOString(), ports: answers })),
  };
  recent.set(key, entry);
  return entry.test;
}

module.exports = { isPrivateAddress, probePort, testConnection };
