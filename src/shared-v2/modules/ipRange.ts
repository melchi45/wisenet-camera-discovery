// Search of an IP range -- SRS FR-2.20 (ROADMAP F8). DOM-free: which addresses are
// asked, and which answers can be a Wisenet camera's. No login: nothing here has
// an account.

import { DEVICE_INFO_URI } from './deviceCheck';
import type { Probe } from './networkTest';
import { isIpv4 } from './savedDevices';

/** A /16. The owner asked for more than 256; this keeps a typing error from
 *  asking millions. */
export const MAX_ADDRESSES = 65536;
/** Most addresses have no device, and each of them takes the whole wait. */
const MAX_PARALLEL = 64;

export interface RangeAnswer {
  status: number;
  headers: Record<string, unknown>;
}
export interface Candidate {
  ip: string;
  port: '80' | '443';
  protocol: 'http' | 'https';
  /** What the device calls its login; '' when it doesn't say. */
  realm: string;
}
/** A request without an account; follows no redirect. */
export type Ask = (url: string) => Promise<RangeAnswer>;

const toNumber = (ip: string): number => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
const toIp = (value: number): string => [24, 16, 8, 0].map((bits) => Math.floor(value / 2 ** bits) % 256).join('.');

/** 10/8, 172.16/12 and 192.168/16; the native host refuses other addresses too. */
function isPrivate(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** null: not a range of at most MAX_ADDRESSES private addresses. */
export function addressesOf(first: string, last: string): string[] | null {
  const [from, to] = [first.trim(), last.trim()];
  if (![from, to].every((ip) => isIpv4(ip) && isPrivate(ip))) return null;
  const count = toNumber(to) - toNumber(from) + 1;
  return count < 1 || count > MAX_ADDRESSES ? null : Array.from({ length: count }, (_, i) => toIp(toNumber(from) + i));
}

/** The realm when a SUNAPI path asks for a Digest login, as every Wisenet camera
 *  does. Another vendor's device can do so too, so the user decides. */
export function loginRealm({ status, headers }: RangeAnswer): string | null {
  const challenge = String(headers['www-authenticate'] ?? '');
  if (status !== 401 || !/^digest\b/i.test(challenge)) return null;
  return (/\brealm="([^"]*)"/i.exec(challenge)?.[1] ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 100);
}

async function askDevice(ip: string, probe: Probe, ask: Ask): Promise<Candidate | null> {
  const open = (await probe(ip, [80, 443])).filter(({ state }) => state === 'open').map(({ port }) => port);
  // HTTP first: a camera with HTTPS only sends it elsewhere, which is no 401.
  for (const [port, protocol] of [['80', 'http'], ['443', 'https']] as const) {
    if (!open.includes(Number(port))) continue;
    const realm = await ask(`${protocol}://${ip}:${port}${DEVICE_INFO_URI}`).then(loginRealm, () => null);
    if (realm !== null) return { ip, port, protocol, realm };
  }
  return null;
}

/** Rejects when the native host cannot be reached. `onAsked` after each address. */
export async function searchRange(
  addresses: string[], probe: Probe, ask: Ask, signal: AbortSignal, onAsked: (candidate: Candidate | null) => void,
): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const work = async (): Promise<void> => {
    while (next < addresses.length && !signal.aborted && failure === null) {
      try {
        const candidate = await askDevice(addresses[next++], probe, ask);
        if (!signal.aborted) onAsked(candidate);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, addresses.length) }, work));
  if (failure !== null && !signal.aborted) throw (failure as { error: unknown }).error;
}
