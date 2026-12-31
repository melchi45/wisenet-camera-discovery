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
    for (let look = 0; look < LOOKS; look++) {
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

/** One device after the other: when a change turns out wrong, the user can
 *  still stop before the rest have it. */
export async function changeSettings(
  targets: readonly CheckTarget[], change: SettingChange, request: DeviceRequest, signal: AbortSignal,
  onResult: (target: CheckTarget, outcome: ChangeOutcome | { state: 'running' }) => void, pauseMs?: number,
): Promise<void> {
  for (const target of targets) {
    if (signal.aborted) {
      onResult(target, { state: 'stopped' });
      continue;
    }
    onResult(target, { state: 'running' });
    onResult(target, await changeSetting(target, change, request, pauseMs));
  }
}
