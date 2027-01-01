// Device status -- SRS FR-2.21 (ROADMAP F13). DOM-free: what counts as a
// problem, since when, and one round over all devices. siteStatusDialog.ts has the dialog.

import { BULK_REFUSALS } from './accountCheck';
import { checkDevices, type CheckResult, type CheckTarget, type HttpAnswer, type TakeSnapshot } from './deviceCheck';
import type { PictureProblem } from './pictureCheck';
import type { Account } from './savedAccounts';

/** `down`: nothing can be read from the device. */
export type Level = 'down' | 'attention' | 'ok';
export type Problem =
  | { kind: 'storage'; type: string; status: string }
  | { kind: 'clock'; offsetSeconds: number }
  | { kind: 'picture'; picture: PictureProblem }
  | { kind: 'result'; result: CheckResult };
export interface Condition { level: Level; problems: Problem[] }

export const MAX_CLOCK_OFFSET = 60;
/** What a storage that works tells. Any other word is shown as a problem. */
const GOOD_STORAGE = ['', 'active', 'normal'];
const ORDER: Level[] = ['down', 'attention', 'ok'];

/** `pictures`: FR-2.30, when they are checked. */
export function conditionOf(result: CheckResult, pictures: readonly PictureProblem[] = []): Condition {
  if (result.state !== 'ok') return { level: 'down', problems: [{ kind: 'result', result }] };
  const { storage, clock } = result.readings;
  const problems: Problem[] = [];
  if (storage.state === 'ok') {
    storage.value.filter(({ status }) => !GOOD_STORAGE.includes(status.toLowerCase())).forEach(({ type, status }) => problems.push({ kind: 'storage', type, status }));
  }
  if (clock.state === 'ok' && Math.abs(clock.value.offsetSeconds) > MAX_CLOCK_OFFSET) problems.push({ kind: 'clock', offsetSeconds: clock.value.offsetSeconds });
  pictures.forEach((picture) => problems.push({ kind: 'picture', picture }));
  return { level: problems.length === 0 ? 'ok' : 'attention', problems };
}

export interface DeviceState {
  target: CheckTarget;
  result: CheckResult;
  condition: Condition;
  /** When this condition was first seen, in ms. */
  since: number;
  /** The last answer, or null when there was none yet. */
  answeredAt: number | null;
}

/** What stays the same while only a number changes, as the seconds of a clock. */
const sameAs = ({ level, problems }: Condition): string => JSON.stringify([level, problems.map((problem) => (problem.kind === 'clock' ? 'clock'
  : problem.kind === 'storage' ? [problem.type, problem.status] : problem.kind === 'picture' ? problem.picture : problem.result.state))]);

/** By MAC address. */
export class SiteStatus {
  readonly devices = new Map<string, DeviceState>();

  update(key: string, target: CheckTarget, result: CheckResult, now: number, pictures: readonly PictureProblem[] = []): void {
    if (result.state === 'waiting' || result.state === 'running' || result.state === 'stopped') return; // says nothing about the device
    const before = this.devices.get(key);
    const condition = conditionOf(result, pictures);
    this.devices.set(key, {
      target, result, condition,
      since: before !== undefined && sameAs(before.condition) === sameAs(condition) ? before.since : now,
      answeredAt: result.state === 'unreachable' ? before?.answeredAt ?? null : now,
    });
  }

  /** Devices that left the list. */
  keep(keys: readonly string[]): void {
    [...this.devices.keys()].filter((key) => !keys.includes(key)).forEach((key) => this.devices.delete(key));
  }

  /** The worst first, else in the order of `keys`. */
  sorted(keys: readonly string[]): DeviceState[] {
    const states = keys.map((key) => this.devices.get(key)).filter((device) => device !== undefined);
    return ORDER.flatMap((level) => states.filter(({ condition }) => condition.level === level));
  }

  count(level: Level): number {
    return [...this.devices.values()].filter(({ condition }) => condition.level === level).length;
  }
}

/** One login per device. Ends after `BULK_REFUSALS` in a row, as the check of the saved accounts does; then returns how many were not asked. */
export async function readSite(
  targets: ReadonlyMap<CheckTarget, Account>, request: (target: CheckTarget, uri: string, account: Account) => Promise<HttpAnswer>, signal: AbortSignal,
  onRefused: (target: CheckTarget, status: number) => void, onResult: (target: CheckTarget, result: CheckResult) => void, takeSnapshot?: TakeSnapshot,
): Promise<number> {
  const stop = new AbortController();
  if (signal.aborted) stop.abort();
  signal.addEventListener('abort', () => stop.abort(), { once: true });
  const refused = new Set<CheckTarget>();
  let inARow = 0;
  let isBulk = false;
  let notAsked = 0;
  await checkDevices([...targets.keys()], async (target, uri) => {
    const answer = await request(target, uri, targets.get(target)!);
    if ((answer.status === 401 || answer.status === 490) && !refused.has(target)) {
      refused.add(target);
      // Noted here: after an abort the result is only "stopped", and the account would be tried again.
      onRefused(target, answer.status);
      inARow += 1;
      if (inARow >= BULK_REFUSALS) {
        isBulk = true;
        stop.abort();
      }
    }
    return answer;
  }, stop.signal, (target, result) => {
    if (result.state === 'ok') inARow = 0;
    if (result.state === 'stopped' && !refused.has(target)) notAsked += 1;
    onResult(target, result);
  }, takeSnapshot);
  return isBulk ? notAsked : 0;
}
