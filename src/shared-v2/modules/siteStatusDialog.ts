// The "Device status" dialog -- SRS FR-2.21 (ROADMAP F13): the listed devices
// with a saved account, read again every few minutes while it is open.
// Extension only, as "Check devices". The rules are in siteStatus.ts.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { formatOffset, type CheckTarget } from './deviceCheck';
import { clockText, itemText, recordingText, resultText, storageText } from './deviceCheckDialog';
import { deviceUrl } from './settingsDialog';
import { setupDialog, type DialogController } from './dialog';
import { NativeHttp } from './nativeHttp';
import { accountKey, savedAccounts, type Account } from './savedAccounts';
import { readSite, SiteStatus, type DeviceState, type Problem } from './siteStatus';

declare var IS_EXTENSION: boolean;

const INTERVAL_KEY = 'wisenet-status-interval';
const MINUTES = [1, 5, 10, 30];

let dialog: DialogController;
let listedDevices: () => CheckTarget[] = () => [];
let site = new SiteStatus();
/** The order of the list, by MAC address. */
let keys: string[] = [];
let withoutAccount = 0;
let notAsked = 0;
let checkedAt: Date | null = null;
let run: { controller: AbortController; http: NativeHttp } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function problemText(problem: Problem): string {
  switch (problem.kind) {
    case 'storage': return t('site.storageProblem', { status: [problem.type, problem.status].filter((part) => part !== '').join(' ') });
    case 'clock': return t('site.clockProblem', { offset: formatOffset(problem.offsetSeconds) });
    default: return resultText(problem.result).text;
  }
}

/** With the date when it is not today. */
function timeText(time: number): string {
  const date = new Date(time);
  return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString() : date.toLocaleString();
}

function rowOf({ target, result, condition, since, answeredAt }: DeviceState): HTMLTableRowElement {
  const row = document.createElement('tr');
  row.dataset.level = condition.level;
  const readings = result.state === 'ok' ? result.readings : null;
  const cells = [
    target.name, target.ip, condition.level === 'ok' ? t('check.ok') : condition.problems.map(problemText).join(', '), timeText(since),
    ...(readings === null ? ['', '', ''] : [itemText(readings.storage, storageText), itemText(readings.recording, recordingText), itemText(readings.clock, clockText)]),
    answeredAt === null ? '' : timeText(answeredAt),
  ];
  cells.forEach((text) => { row.insertCell().textContent = text; });
  row.cells[2].title = resultText(result).title;
  return row;
}

function render(): void {
  document.querySelector('#site_status_table tbody')!.replaceChildren(...site.sorted(keys).map(rowOf));
  const lines = [
    keys.length === 0 ? t('site.none') : t('site.summary', { ok: site.count('ok'), attention: site.count('attention'), down: site.count('down') }),
    keys.length > 0 && withoutAccount > 0 ? t('site.withoutAccount', { count: withoutAccount }) : '',
    notAsked > 0 ? t('accountCheck.bulk', { count: notAsked }) : '',
    run !== null ? t('check.running') : checkedAt === null ? '' : t('site.checked', { time: timeText(checkedAt.getTime()) }),
  ];
  byId('site_status_message').textContent = lines.filter((line) => line !== '').join(' · ');
  byId<HTMLButtonElement>('site_status_now').disabled = run !== null || keys.length === 0;
}

const interval = (): number => Number(byId<HTMLSelectElement>('site_status_interval').value) * 60000;

function plan(): void {
  clearTimeout(timer);
  // After many refusals in a row somebody has to look first.
  if (dialog.isOpen() && run === null && notAsked === 0 && keys.length > 0) timer = setTimeout(() => void check(), interval());
}

async function check(): Promise<void> {
  if (run !== null) return;
  clearTimeout(timer);
  // Read anew each time: devices come, get another address, and get an account.
  const listed = new Map<string, CheckTarget>();
  withoutAccount = 0;
  listedDevices().forEach((target) => {
    const key = accountKey(target.mac);
    // A refused one is not asked again, but stays in the table.
    if (savedAccounts.has(key) || savedAccounts.isRefused(key) || savedAccounts.isLocked(key)) listed.set(key, target);
    else withoutAccount += 1;
  });
  keys = [...listed.keys()];
  site.keep(keys);
  notAsked = 0;
  if (keys.length === 0) return render();

  const current = { controller: new AbortController(), http: new NativeHttp() };
  run = current;
  render();
  const accounts = new Map<CheckTarget, Account>();
  await Promise.all([...listed].map(async ([key, target]) => {
    const account = await savedAccounts.get(key);
    if (account !== null) accounts.set(target, account);
    else if (run === current) site.update(key, target, { state: savedAccounts.isLocked(key) ? 'locked' : savedAccounts.isRefused(key) ? 'login' : 'noAccount' }, Date.now());
  }));
  const refusals: Promise<unknown>[] = [];
  const left = await readSite(
    accounts, (target, uri, { username, password }) => current.http.get(deviceUrl(target, uri), username, password), current.controller.signal,
    (target, status) => refusals.push(savedAccounts.loginFailed(target.mac, status)),
    (target, result) => {
      if (run !== current) return; // the dialog was closed
      site.update(accountKey(target.mac), target, result, Date.now());
      render();
    },
  );
  current.http.close();
  await Promise.allSettled(refusals);
  if (run !== current) return;
  run = null;
  notAsked = left;
  checkedAt = new Date();
  render();
  plan();
}

function onClosed(): void {
  clearTimeout(timer);
  const stopped = run;
  run = null;
  stopped?.controller.abort();
  stopped?.http.close();
}

/** `listed`: the rows the discovery list shows now. */
export function setupSiteStatus(listed: () => CheckTarget[]): void {
  if (!IS_EXTENSION) return; // the button stays hidden
  listedDevices = listed;
  dialog = setupDialog('site_status_modal', onClosed);
  const select = byId<HTMLSelectElement>('site_status_interval');
  const fillIntervals = (): void => {
    const chosen = select.value === '' ? Number(localStorage.getItem(INTERVAL_KEY)) : Number(select.value);
    select.replaceChildren(...MINUTES.map((minutes) => new Option(t('site.minutes', { count: minutes }), String(minutes))));
    select.value = String(MINUTES.includes(chosen) ? chosen : 5);
  };
  fillIntervals();
  select.addEventListener('change', () => {
    localStorage.setItem(INTERVAL_KEY, select.value);
    plan();
  });
  const opener = byId('discovery_status');
  opener.hidden = false;
  opener.addEventListener('click', () => {
    site = new SiteStatus();
    checkedAt = null;
    dialog.open(byId('site_status_now'));
    void check();
  });
  byId('site_status_now').addEventListener('click', () => void check());
  onLocaleChanged(() => {
    fillIntervals();
    render();
  });
}
