// Checks once whether the saved accounts still work -- docs/saved-accounts/
// FR-7. The rules only; accountCheckControl.ts has the page's part.

import { checkDevices, DEVICE_INFO_URI, type CheckResult, type CheckTarget, type HttpAnswer } from './deviceCheck';
import type { Account } from './savedAccounts';

/** So many refusals without a login between them: the passwords were changed
 *  everywhere, and asking the others would only bring them closer to a lock. */
export const BULK_REFUSALS = 5;
export const RETRY_MS = 30000;

/** `unreadable`: the saved account could not be decrypted. `notAsked`: ended before its turn. */
export type AccountState = 'ok' | 'login' | 'locked' | 'unreachable' | 'failed' | 'unreadable' | 'notAsked';

export interface AccountCheckOptions {
  targets: CheckTarget[];
  /** null: there is none that can be used. */
  account(mac: string): Promise<Account | null>;
  request(target: CheckTarget, uri: string, account: Account): Promise<HttpAnswer>;
  /** The device refused the saved account, with 401 or 490. */
  onRefused(target: CheckTarget, status: number): void;
  onOk?(target: CheckTarget, result: Extract<CheckResult, { state: 'ok' }>): void;
  onProgress?(done: number): void;
  signal: AbortSignal;
  retryMs?: number;
}

export interface AccountCheckOutcome {
  states: Map<CheckTarget, AccountState>;
  /** Ended after `BULK_REFUSALS`. */
  bulk: boolean;
}

const NOT_READ: HttpAnswer = { status: 404, body: '' };

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

/** One login per device. Only a device that did not answer at all is asked once more. */
export async function checkSavedAccounts(options: AccountCheckOptions): Promise<AccountCheckOutcome> {
  const { targets, signal } = options;
  const states = new Map<CheckTarget, AccountState>(targets.map((target) => [target, 'notAsked']));
  const stop = new AbortController();
  if (signal.aborted) stop.abort();
  signal.addEventListener('abort', () => stop.abort(), { once: true });
  let inARow = 0;
  let bulk = false;

  const settle = (target: CheckTarget, state: AccountState): void => {
    states.set(target, state);
    options.onProgress?.([...states.values()].filter((one) => one !== 'notAsked').length);
  };

  const round = async (asked: CheckTarget[]): Promise<void> => {
    // Read again for the second round: a new one may have been saved meanwhile.
    const accounts = new Map<CheckTarget, Account>();
    await Promise.all(asked.map(async (target) => {
      const account = await options.account(target.mac);
      if (account === null) settle(target, 'unreadable');
      else accounts.set(target, account);
    }));
    await checkDevices([...accounts.keys()], async (target, uri) => {
      if (uri !== DEVICE_INFO_URI) return NOT_READ; // the login is all that matters here
      const answer = await options.request(target, uri, accounts.get(target)!);
      // Noted here, not from the result: after an abort that one is only "stopped",
      // and the refused account would be tried again next time.
      if (answer.status === 401 || answer.status === 490) {
        settle(target, answer.status === 401 ? 'login' : 'locked');
        options.onRefused(target, answer.status);
        inARow += 1;
        if (inARow >= BULK_REFUSALS && !stop.signal.aborted) {
          bulk = true;
          stop.abort();
        }
      }
      return answer;
    }, stop.signal, (target, result) => {
      if (result.state === 'ok') {
        inARow = 0;
        settle(target, 'ok');
        options.onOk?.(target, result);
      } else if (result.state === 'unreachable' || result.state === 'failed') settle(target, result.state);
    });
  };

  await round(targets);
  const silent = targets.filter((target) => states.get(target) === 'unreachable');
  if (silent.length > 0 && !stop.signal.aborted) {
    await pause(options.retryMs ?? RETRY_MS, stop.signal);
    if (!stop.signal.aborted) await round(silent);
  }
  return { states, bulk };
}
