// Network test of the "Check devices" dialog -- SRS FR-2.16 (ROADMAP F25).
// DOM-free: which ports are tried and what is kept of the native host's
// `tcpProbe` answer.

import type { CheckTarget } from './deviceCheck';

export interface PortAnswer {
  port: number;
  /** closed: the device refused; noAnswer: nothing came back (off, another
   *  network, or a firewall that drops). */
  state: 'open' | 'closed' | 'noAnswer';
  /** Time to connect, for an open port. */
  ms?: number;
}

export type NetworkResult =
  | { state: 'waiting' | 'running' | 'stopped' | 'oldHost' }
  | { state: 'failed'; detail: string }
  | { state: 'done'; ports: PortAnswer[] };

/** The host does not know `tcpProbe`: it was installed from an older folder. */
export class OldHostError extends Error {}

export type Probe = (ip: string, ports: number[]) => Promise<PortAnswer[]>;

const MAX_PARALLEL = 4;
/** More than the host needs for all ports. */
const PROBE_TIMEOUT_MS = 10000;

/** The usual ports, and the one the device is listed with. */
export function portsToTest(target: CheckTarget): { name: string; port: number }[] {
  const ports = [{ name: 'HTTP', port: 80 }, { name: 'HTTPS', port: 443 }, { name: 'RTSP', port: 554 }];
  const listed = Number(target.port);
  if (Number.isInteger(listed) && listed > 0 && listed <= 65535 && !ports.some(({ port }) => port === listed)) {
    ports.splice(2, 0, { name: target.protocol === 'https' ? 'HTTPS' : 'HTTP', port: listed });
  }
  return ports;
}

async function testDevice(target: CheckTarget, probe: Probe, timeoutMs: number): Promise<NetworkResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
  });
  try {
    const wanted = portsToTest(target).map(({ port }) => port);
    const answers = await Promise.race([probe(target.ip, wanted), deadline]);
    return { state: 'done', ports: wanted.map((port) => answers.find((answer) => answer.port === port) ?? { port, state: 'noAnswer' }) };
  } catch (error) {
    if (error instanceof OldHostError) return { state: 'oldHost' };
    return { state: 'failed', detail: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

export async function testNetwork(
  targets: CheckTarget[], probe: Probe, signal: AbortSignal,
  onResult: (target: CheckTarget, result: NetworkResult) => void, timeoutMs = PROBE_TIMEOUT_MS,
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
      const result = await testDevice(target, probe, timeoutMs);
      onResult(target, signal.aborted && result.state !== 'done' ? { state: 'stopped' } : result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, targets.length) }, worker));
}

/** `HTTP 80: 3 ms · HTTPS 443: Closed · RTSP 554: No answer`. */
export function portsText(target: CheckTarget, ports: PortAnswer[], words: { closed: string; noAnswer: string }): string {
  if (ports.every((answer) => answer.state === 'noAnswer')) return words.noAnswer;
  const names = portsToTest(target);
  return ports.map(({ port, state, ms }) => {
    const name = names.find((candidate) => candidate.port === port)?.name ?? '';
    const text = state === 'open' ? `${ms === undefined || ms < 1 ? '<1' : Math.round(ms)} ms` : words[state];
    return `${name} ${port}: ${text}`;
  }).join(' · ');
}
