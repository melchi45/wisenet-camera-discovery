// The check of the saved accounts when the window is first opened in a browser
// session: its setting, its line under the discovery list, and the way to a new
// password -- docs/saved-accounts/ FR-7. Extension only, off until turned on.

import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import { checkSavedAccounts, type AccountCheckOutcome, type AccountState } from './accountCheck';
import type { CheckTarget } from './deviceCheck';
import { openDeviceCheck } from './deviceCheckDialog';
import { deviceUrl } from './settingsDialog';
import { rememberDeviceDetails } from './installationReport';
import { NativeHttp } from './nativeHttp';
import { OldHostError } from './networkTest';
import { savedAccounts } from './savedAccounts';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'wisenet-check-accounts-at-start';
/** In chrome.storage.session, which ends with the browser or a reload of the extension. */
const DONE_KEY = 'accountCheckDone';
/** The answers to the first discovery round. */
const DISCOVERY_MS = 15000;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const isEnabled = (): boolean => localStorage.getItem(SETTING_KEY) === '1';

let run: AbortController | null = null;
/** The line's text, for a change of the language. */
let text: () => string = () => '';
let title: () => string = () => '';
let toFix: CheckTarget[] = [];

function render(): void {
  byId('account_check_text').textContent = text();
  byId('account_check_text').title = title();
  byId('account_check_fix').hidden = toFix.length === 0;
  byId('account_check_status').hidden = byId('account_check_text').textContent === '';
}

function show(next: () => string, details: () => string = () => '', fix: CheckTarget[] = []): void {
  text = next;
  title = details;
  toFix = fix;
  render();
}

/** Ends a check that is running, and takes the line away. */
function dismiss(): void {
  run?.abort();
  run = null;
  show(() => '');
}

/** Only one window, and only once in a browser session. */
async function claim(): Promise<boolean> {
  return await navigator.locks.request('wisenet-account-check', async () => {
    if ((await chrome.storage.session.get(DONE_KEY))[DONE_KEY] === true) return false;
    await chrome.storage.session.set({ [DONE_KEY]: true });
    return true;
  });
}

const REASONS = {
  login: () => t('status.auth401'), locked: () => t('status.locked490'), unreachable: () => t('check.unreachable'),
} as const;

/** `refusedBefore`: refused in an earlier session, and not asked now. */
function showOutcome({ states, bulk }: AccountCheckOutcome, refusedBefore: CheckTarget[], notListed: number): void {
  const inState = (...wanted: AccountState[]): CheckTarget[] => [...states].filter(([, state]) => wanted.includes(state)).map(([target]) => target);
  const refused = [...refusedBefore, ...inState('login')];
  const notAsked = inState('notAsked');
  show(() => [
    bulk ? t('accountCheck.bulk', { count: notAsked.length }) : '',
    ...([
      ['accountCheck.ok', inState('ok').length], ['accountCheck.refused', refused.length], ['accountCheck.locked', inState('locked').length],
      ['accountCheck.noAnswer', inState('unreachable').length], ['accountCheck.failed', inState('failed', 'unreadable').length],
      ['accountCheck.notListed', notListed],
    ] as const).map(([key, count]) => (count === 0 ? '' : t(key, { count }))),
  ].filter((part) => part !== '').join(' · '), () => [
    ...refusedBefore.map((target) => [target, 'login'] as const), ...states,
  ].filter(([, state]) => state in REASONS)
    .map(([{ name, ip }, state]) => `${name} (${ip}): ${REASONS[state as keyof typeof REASONS]()}`).join('\n'),
  bulk ? [...refused, ...notAsked] : refused);
}

/** `answered`: devices that answered the discovery. A saved device that did not
 *  is left out: another one can have its address now. */
async function start(answered: () => CheckTarget[]): Promise<void> {
  if (!isEnabled() || run !== null || savedAccounts.count === 0) return;
  const listed = answered();
  if (listed.length === 0 || !(await claim())) return;
  const targets = listed.filter(({ mac }) => savedAccounts.has(mac));
  const refusedBefore = listed.filter(({ mac }) => savedAccounts.isRefused(mac));
  const notListed = savedAccounts.usableCount - targets.length;
  const mine = new AbortController();
  run = mine;
  const http = new NativeHttp();
  const progress = (done: number): void => {
    if (run === mine) show(() => t('accountCheck.progress', { done, total: targets.length }));
  };
  if (targets.length > 0) progress(0);
  const outcome = await checkSavedAccounts({
    targets,
    account: (mac) => savedAccounts.get(mac),
    request: (target, uri, { username, password }) => http.get(deviceUrl(target, uri), username, password),
    onRefused: ({ mac }, status) => void savedAccounts.loginFailed(mac, status),
    onOk: ({ ip, mac }, { readings: { model, firmware, serial } }) => rememberDeviceDetails(ip, mac, { model, firmware, serial }), // FR-2.14
    onProgress: progress,
    signal: mine.signal,
  });
  http.close();
  if (run !== mine) return; // dismissed
  run = null;
  const states = [...outcome.states.values()];
  if (states.length > 0 && states.every((state) => state === 'unreadable')) {
    const { problem } = savedAccounts;
    show(() => (problem instanceof OldHostError ? t('network.oldHost') : t('accountCheck.unreadable', { message: problem?.message ?? '' })));
  } else showOutcome(outcome, refusedBefore, notListed);
}

function mountSetting(): void {
  const section = document.createElement('div');
  section.id = 'settings_account_check';
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'accountCheck.heading');
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.id = 'settings_account_check_enabled';
  box.checked = isEnabled();
  box.addEventListener('change', () => localStorage.setItem(SETTING_KEY, box.checked ? '1' : '0'));
  const label = document.createElement('label');
  label.htmlFor = box.id;
  translateElement(label, 'accountCheck.enabled');
  row.append(label, box);
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'accountCheck.hint');
  section.append(heading, row, hint);
  document.getElementById('settings_form')!.append(section);
}

export function setupAccountCheck(answered: () => CheckTarget[]): void {
  if (!IS_EXTENSION) return;
  mountSetting();
  byId('account_check_close').addEventListener('click', dismiss);
  byId('account_check_fix').addEventListener('click', () => {
    const devices = toFix;
    dismiss();
    openDeviceCheck(devices);
  });
  // Both would sign in to the same devices.
  byId('discovery_check').addEventListener('click', () => { if (run !== null) dismiss(); });
  onLocaleChanged(render);
  setTimeout(() => void start(answered).catch((error) => console.error('check of the saved accounts:', error)), DISCOVERY_MS);
}
