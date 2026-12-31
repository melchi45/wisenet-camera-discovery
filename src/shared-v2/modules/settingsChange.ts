// Changing a setting of a device -- SRS FR-2.24 (ROADMAP F14; the other
// settings of stage 4 are to use it). DOM-free. A device that says "OK" may
// still not have done it, so what counts is what it tells afterwards.

import type { CheckTarget, DeviceRequest } from './deviceCheck';

export interface SettingChange {
  /** Tells the setting; asked before and after. */
  viewUri: string;
  /** The request that changes it, made from the present setting. Null: nothing to change. Throws `NotPossibleError`. */
  uriFor(body: string): string | null;
  isDone(body: string): boolean;
  /** How often it is asked for the result, a second apart. */
  looks?: number;
}

export class NotPossibleError extends Error {}

/** `body`: the setting as the device tells it now. */
export type ChangeOutcome =
  | { state: 'changed' | 'same' | 'notConfirmed'; body: string }
  | { state: 'notPossible' | 'unreachable' | 'stopped' }
  /** The change was sent, and nothing is known about it. Not sent again. */
  | { state: 'unknown' }
  | { state: 'failed'; code: number };

const REQUEST_TIMEOUT_MS = 10000;
const LOOKS = 3;
const MAX_READS = 6;

const inTime = <T>(answer: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('timeout')), REQUEST_TIMEOUT_MS); });
  return Promise.race([answer, tooLate]).finally(() => clearTimeout(timer));
};

/** Never rejects. The change itself is sent once at most. */
export async function changeSetting(target: CheckTarget, change: SettingChange, request: DeviceRequest, pauseMs = 1000): Promise<ChangeOutcome> {
  let uri: string | null;
  try {
    const now = await inTime(request(target, change.viewUri));
    if (now.status !== 200) return { state: 'failed', code: now.status };
    uri = change.uriFor(now.body);
    if (uri === null) return { state: 'same', body: now.body };
  } catch (error) {
    return { state: error instanceof NotPossibleError ? 'notPossible' : 'unreachable' };
  }
  try {
    const { status } = await inTime(request(target, uri));
    if (status !== 200) return { state: 'failed', code: status };
    let body = '';
    for (let look = 0; look < (change.looks ?? LOOKS); look++) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
      const after = await inTime(request(target, change.viewUri));
      if (after.status !== 200) return { state: 'unknown' };
      body = after.body;
      if (change.isDone(body)) return { state: 'changed', body };
    }
    return { state: 'notConfirmed', body };
  } catch {
    return { state: 'unknown' };
  }
}

/** One after the other: when a change turns out wrong, the user can still stop
 *  before the rest have it. After a refused login the device's other changes
 *  are left out, or it could lock the account. */
export async function changeSettings<Job extends { target: CheckTarget; change: SettingChange }>(
  jobs: readonly Job[], request: (job: Job, uri: string) => ReturnType<DeviceRequest>, signal: AbortSignal,
  onResult: (job: Job, outcome: ChangeOutcome | { state: 'running' }) => void, pauseMs?: number,
): Promise<void> {
  const refused = new Set<CheckTarget>();
  for (const job of jobs) {
    if (signal.aborted || refused.has(job.target)) {
      onResult(job, { state: 'stopped' });
      continue;
    }
    onResult(job, { state: 'running' });
    const outcome = await changeSetting(job.target, job.change, (_target, uri) => request(job, uri), pauseMs);
    if (outcome.state === 'failed' && (outcome.code === 401 || outcome.code === 490)) refused.add(job.target);
    onResult(job, outcome);
  }
}

/** Reads a setting of several devices. `body` is null without a good answer. */
export async function readSetting<Device>(
  devices: readonly Device[], uri: string, request: (device: Device, uri: string) => ReturnType<DeviceRequest>, signal: AbortSignal,
  onBody: (device: Device, body: string | null) => void,
): Promise<void> {
  const queue = devices.slice();
  const worker = async (): Promise<void> => {
    for (let device = queue.shift(); device !== undefined && !signal.aborted; device = queue.shift()) {
      const body = await inTime(request(device, uri)).then((answer) => (answer.status === 200 ? answer.body : null), () => null);
      if (!signal.aborted) onBody(device, body);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_READS, devices.length) }, worker));
}
