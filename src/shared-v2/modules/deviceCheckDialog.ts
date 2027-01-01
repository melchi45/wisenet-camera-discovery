// The "Check devices" dialog -- SRS FR-2.15 (ROADMAP F4) and its network test
// (FR-2.16, F25). The rules are in deviceCheck.ts and networkTest.ts. Extension only: a web page can't reach the cameras.

import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import { toCsv } from '../../nodejs/csv';
import {
  checkDevices, formatOffset, SNAPSHOT_URI,
  type CheckResult, type CheckTarget, type ClockState, type Item, type RecordingSetup, type Snapshot, type StorageState,
} from './deviceCheck';
import { setupDialog, type DialogController } from './dialog';
import { csvFileName, downloadCsv } from './discoveryExport';
import { shareChecks, shareSnapshots, snapshotsAllowed, type SharedCheck, type SharedSnapshot } from './checkSharingSettings';
import { rememberDeviceDetails } from './installationReport';
import { NativeHttp } from './nativeHttp';
import { OldHostError, portsText, testNetwork, type NetworkResult } from './networkTest';
import { bindRememberCheckbox, onSavedAccountsChanged, savedAccounts, type Account } from './savedAccounts';
import { isRecorder } from './nvrChannels';
import { isIpv4 } from './savedDevices';
import { deviceUrl } from './settingsDialog';
import { openSettingsBackup, setupSettingsBackup, type BackupTarget } from './settingsBackupDialog';
import { shrinkPicture } from './snapshot';
import { openCompatCheck, setupCompatCheck, type CompatTarget } from './compatCheckDialog';
import { openStandardSettings, setupStandardSettings } from './standardSettingsDialog';
import { openStorageCalc, setupStorageCalc } from './storageCalcDialog';
import { openTimeSetting, setupTimeSetting, type TimeTarget } from './timeSettingDialog';
import { openVideoSetting, setupVideoSetting, type VideoTarget } from './videoSettingDialog';

declare var IS_EXTENSION: boolean;

interface Entry {
  target: CheckTarget;
  checkbox: HTMLInputElement;
  row: HTMLTableRowElement;
  /** Shown while the device has a saved account. */
  key: HTMLElement;
  result?: CheckResult;
  network?: NetworkResult;
  /** What the device accepted in this dialog, for FR-2.24. */
  account?: Account;
}

/** While the page is open, for the checklist (FR-2.33). */
const lastChecks = new Map<string, CheckResult>();
const targetKey = ({ mac, ip }: { mac: string; ip: string }): string => mac.toUpperCase() || ip;
export const lastCheckOf = (target: { mac: string; ip: string }): CheckResult | undefined => lastChecks.get(targetKey(target));

const CLOCK_CELL = 9;
const NETWORK_CELL = 10;
const SNAPSHOT_CELL = 11;

let dialog: DialogController;
let entries: Entry[] = [];
let listedDevices: () => CheckTarget[] = () => [];
/** The column the table was last sorted by. */
let sorted: { cell: number; ascending: boolean } | null = null;
/** The run in progress. */
let run: { controller: AbortController; http: NativeHttp; total: number; done: number } | null = null;

const input = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const button = (id: string): HTMLButtonElement => document.getElementById(id) as HTMLButtonElement;

export function itemText<T>(item: Item<T>, format: (value: T) => string): string {
  if (item.state === 'ok') return format(item.value);
  return t(item.state === 'noAnswer' ? 'check.unreachable' : 'check.unavailable');
}

export function storageText(storages: StorageState[]): string {
  if (storages.length === 0) return t('check.off');
  return storages.map(({ type, status, used }) =>
    [type, used === undefined ? '' : `${used}%`, status].filter((part) => part !== '').join(' ')).join(', ');
}

export function recordingText(groups: RecordingSetup[]): string {
  return groups.map(({ channels, normal, event }) => `${groups.length > 1 ? channels.join(',') + ': ' : ''}${normal} / ${event}`).join('; ');
}

export function clockText({ offsetSeconds, sync }: ClockState): string {
  return formatOffset(offsetSeconds) + (sync === '' ? '' : ` (${sync})`);
}

export function resultText(result: CheckResult | undefined): { text: string; title: string } {
  switch (result?.state) {
    case undefined: return { text: '', title: '' };
    case 'login': return { text: t('status.auth401'), title: t('status.auth401Hint') };
    case 'locked': return { text: t('status.locked490'), title: t('status.locked490Hint') };
    case 'unreachable': return { text: t('check.unreachable'), title: result.detail };
    case 'failed': return { text: t('check.failed', { code: result.code }), title: '' };
    default: return { text: t(`check.${result!.state}` as 'check.waiting'), title: '' };
  }
}

/** Result, model, firmware, serial number, storage, recording, clock. */
function resultCells(result: CheckResult | undefined): string[] {
  const { text } = resultText(result);
  if (result?.state !== 'ok') return [text, '', '', '', '', '', ''];
  const { model, firmware, serial, storage, recording, clock } = result.readings;
  return [text, model, firmware, serial, itemText(storage, storageText), itemText(recording, recordingText), itemText(clock, clockText)];
}

function networkText({ target, network }: Entry): { text: string; title: string } {
  switch (network?.state) {
    case undefined: return { text: '', title: '' };
    case 'done': return { text: portsText(target, network.ports, { closed: t('network.closed'), noAnswer: t('check.unreachable') }), title: '' };
    case 'oldHost': return { text: t('network.oldHost'), title: '' };
    case 'failed': return { text: t('check.unavailable'), title: network.detail };
    default: return { text: t(`check.${network!.state}` as 'check.waiting'), title: '' };
  }
}

function renderSnapshot({ target, result, row }: Entry): void {
  const cell = row.cells[SNAPSHOT_CELL];
  const snapshot = result?.state === 'ok' ? result.readings.snapshot : undefined;
  if (snapshot?.state === 'ok') {
    const picture = document.createElement('img');
    picture.src = snapshot.value;
    picture.alt = `${target.name} ${target.ip}`;
    cell.replaceChildren(picture);
  } else {
    cell.textContent = snapshot === undefined ? '' : snapshot.state === 'oldHost' ? t('network.oldHost') : itemText(snapshot, String);
  }
}

function renderEntry(entry: Entry): void {
  resultCells(entry.result).forEach((text, index) => { entry.row.cells[index + 3].textContent = text; });
  entry.row.cells[3].title = resultText(entry.result).title;
  entry.row.dataset.state = entry.result?.state ?? '';
  const network = networkText(entry);
  entry.row.cells[NETWORK_CELL].textContent = network.text;
  entry.row.cells[NETWORK_CELL].title = network.title;
  renderSnapshot(entry);
}

/** What a column is sorted by; '' when the device has no value there. */
function sortValue({ target, result, row }: Entry, cell: number): string | number {
  if (cell === 1) return target.name; // the cell has the key sign too
  if (cell > 3 && cell < NETWORK_CELL) {
    if (result?.state !== 'ok') return '';
    const { storage, recording, clock } = result.readings;
    if (cell === CLOCK_CELL) return clock.state === 'ok' ? clock.value.offsetSeconds : '';
    if ((cell === 7 && storage.state !== 'ok') || (cell === 8 && recording.state !== 'ok')) return '';
  }
  return row.cells[cell].textContent!;
}

function renderSort(): void {
  document.querySelectorAll<HTMLTableCellElement>('#device_check_table thead th').forEach((th) => {
    if (th.cellIndex === sorted?.cell) th.setAttribute('aria-sort', sorted.ascending ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  });
}

/** Only on a click: rows must not move while results are coming in. */
function sortBy(cell: number): void {
  sorted = { cell, ascending: sorted?.cell === cell ? !sorted.ascending : true };
  const direction = sorted.ascending ? 1 : -1;
  const values = new Map(entries.map((entry) => [entry, sortValue(entry, cell)]));
  entries.sort((one, other) => {
    const [a, b] = [values.get(one)!, values.get(other)!];
    if (a === '' || b === '') return Number(a === '') - Number(b === ''); // without a value last, both ways
    return direction * (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true }));
  });
  document.querySelector('#device_check_table tbody')!.append(...entries.map((entry) => entry.row));
  renderSort();
}

/** Why an account could not be saved; '' when nothing failed. */
let saveProblem = '';

const hasResult = (entry: Entry): boolean => entry.result !== undefined || entry.network !== undefined;

/** Before saving: the selected devices whose login anybody on the network can record. */
function renderHttpWarning(): void {
  const saves = input('device_check_remember').checked && input('device_check_password').value !== '';
  const count = saves ? entries.filter((entry) => entry.checkbox.checked && entry.target.protocol !== 'https').length : 0;
  const text = count > 0 ? `${t('account.withoutHttps', { count })} · ${t('account.httpWarning')}` : '';
  const warning = document.getElementById('device_check_warning')!;
  if (warning.textContent !== text) warning.textContent = text; // not announced again for every key
}

/** FR-2.24: the selected devices that accepted the login and told their clock. */
function timeTargets(): TimeTarget[] {
  return entries.flatMap(({ checkbox, target, account, result }) => (
    checkbox.checked && account !== undefined && result?.state === 'ok' && result.readings.clock.state === 'ok'
      ? [{ target, account, clock: result.readings.clock.value }] : []));
}

/** FR-2.26. */
function backupTargets(): BackupTarget[] {
  return entries.flatMap(({ checkbox, target, account, result }) => (
    checkbox.checked && account !== undefined && result?.state === 'ok'
      ? [{ target, account, model: result.readings.model, hasProfiles: !isRecorder(undefined, result.readings.model) }] : []));
}

/** FR-2.25: not recorders, whose profiles belong to the cameras behind them. */
function videoTargets(): VideoTarget[] {
  return entries.flatMap(({ checkbox, target, account, result }) => (
    checkbox.checked && account !== undefined && result?.state === 'ok' && !isRecorder(undefined, result.readings.model) ? [{ target, account }] : []));
}

/** FR-2.28: one device at a time. */
function compatTargets(): CompatTarget[] {
  return entries.flatMap(({ checkbox, target, account, result }) => (
    checkbox.checked && account !== undefined && result?.state === 'ok' ? [{ target, account, model: result.readings.model, firmware: result.readings.firmware }] : []));
}

function renderControls(): void {
  renderHttpWarning();
  const selected = entries.filter((entry) => entry.checkbox.checked).length;
  const all = input('device_check_all');
  all.checked = selected > 0 && selected === entries.length;
  all.indeterminate = selected > 0 && selected < entries.length;
  [all, input('device_check_user'), input('device_check_password'), input('device_check_snapshot'), ...entries.map((entry) => entry.checkbox)]
    .forEach((control) => { control.disabled = run !== null; });
  input('device_check_snapshot_ai').disabled = run !== null || !input('device_check_snapshot').checked;
  input('device_check_password').required = !entries.some((entry) => entry.checkbox.checked && savedAccounts.has(entry.target.mac));
  input('device_check_remember').disabled = run !== null;
  button('device_check_forget').disabled = run !== null || selected === 0;
  button('device_check_forget_all').disabled = run !== null;
  button('device_check_start').disabled = run !== null || selected === 0;
  button('device_check_network').disabled = run !== null || selected === 0;
  button('device_check_time').disabled = run !== null || timeTargets().length === 0;
  button('device_check_video').disabled = run !== null || videoTargets().length === 0;
  button('device_check_backup').disabled = run !== null || backupTargets().length === 0;
  button('device_check_standard').disabled = run !== null || backupTargets().length === 0;
  button('device_check_storage').disabled = run !== null;
  button('device_check_compat').disabled = run !== null || compatTargets().length !== 1;
  button('device_check_stop').disabled = run === null;
  button('device_check_export').disabled = run !== null || !entries.some(hasResult);
}

function renderAccounts(): void {
  entries.forEach((entry) => { entry.key.hidden = !savedAccounts.has(entry.target.mac); });
  document.getElementById('device_check_accounts')!.hidden = savedAccounts.count === 0;
  document.getElementById('device_check_account_count')!.textContent = t('account.count', { count: savedAccounts.count });
  // The dialog's usual text says that the password is not saved.
  translateElement(document.getElementById('device_check_hint')!, input('device_check_remember').checked ? 'account.hint' : 'check.hint');
}

function renderMessage(): void {
  const refused = entries.filter((entry) => entry.result?.state === 'login').length;
  document.getElementById('device_check_message')!.textContent = run !== null
    ? t('check.progress', { done: run.done, total: run.total })
    : [refused > 0 ? t('check.again', { count: refused }) : '', saveProblem].filter((text) => text !== '').join(' ');
}

async function takeSnapshot(http: NativeHttp, target: CheckTarget, username: string, password: string): Promise<Snapshot> {
  try {
    const answer = await http.getBinary(deviceUrl(target, SNAPSHOT_URI), username, password);
    const value = answer.status === 200 ? await shrinkPicture(answer.body) : undefined;
    return value === undefined ? { state: 'unavailable' } : { state: 'ok', value };
  } catch (error) {
    return { state: error instanceof OldHostError ? 'oldHost' : 'noAnswer' };
  }
}

async function start(): Promise<void> {
  const chosen = entries.filter((entry) => entry.checkbox.checked);
  if (run !== null || chosen.length === 0) return;
  const username = input('device_check_user').value;
  const password = input('device_check_password').value;
  const remember = input('device_check_remember').checked && password !== '';
  const current = { controller: new AbortController(), http: new NativeHttp(), total: chosen.length, done: 0 };
  run = current;
  saveProblem = '';
  renderControls();
  renderMessage();

  // A typed password goes to every selected device; without one, each device
  // gets its saved account.
  const accounts = new Map<CheckTarget, Account>();
  await Promise.all(chosen.map(async (entry) => {
    const account = password !== '' ? { username, password } : await savedAccounts.get(entry.target.mac);
    if (account !== null) accounts.set(entry.target, account);
    else if (run === current) {
      entry.result = { state: savedAccounts.isLocked(entry.target.mac) ? 'locked' : 'noAccount' };
      renderEntry(entry);
      current.done++;
    }
  }));
  const saving: Promise<unknown>[] = [];
  const checked: SharedCheck[] = [];
  const forAi = input('device_check_snapshot').checked && input('device_check_snapshot_ai').checked;
  const pictures: SharedSnapshot[] = [];

  await checkDevices(
    [...accounts.keys()],
    (target, uri) => current.http.get(deviceUrl(target, uri), accounts.get(target)!.username, accounts.get(target)!.password),
    current.controller.signal,
    (target, result) => {
      // Also after the dialog was closed: another attempt would count again.
      if (password === '' && (result.state === 'login' || result.state === 'locked')) saving.push(savedAccounts.loginFailed(target.mac, result.state === 'login' ? 401 : 490));
      if (run !== current) return; // the dialog was closed
      const entry = chosen.find((candidate) => candidate.target === target)!;
      entry.result = result;
      if (result.state === 'ok' || result.state === 'unreachable') lastChecks.set(targetKey(target), result);
      entry.account = result.state === 'ok' ? accounts.get(target) : undefined;
      if (result.state === 'ok' && remember) {
        saving.push(savedAccounts.save(target.mac, { username, password }).then((saved) => { if (!saved) throw new Error(t('account.noMac')); }));
      }
      if (result.state === 'ok') {
        const { snapshot, ...readings } = result.readings;
        const { model, firmware, serial } = readings;
        const now = new Date().toISOString();
        checked.push({ name: target.name, ip: target.ip, mac: target.mac, checkedAt: now, readings });
        if (forAi && snapshot?.state === 'ok') pictures.push({ name: target.name, ip: target.ip, mac: target.mac, takenAt: now, picture: snapshot.value });
        rememberDeviceDetails(target.ip, target.mac, {
          model, firmware, serial, ...(snapshot?.state === 'ok' ? { snapshot: snapshot.value } : {}),
        }); // FR-2.14
      }
      renderEntry(entry);
      if (result.state !== 'waiting' && result.state !== 'running') current.done++;
      renderMessage();
    },
    input('device_check_snapshot').checked ? (target) => takeSnapshot(current.http, target, accounts.get(target)!.username, accounts.get(target)!.password) : undefined,
  );
  await shareChecks(current.http, checked);
  const sharing: unknown = await shareSnapshots(current.http, pictures).then(() => null, (error) => error ?? new Error());
  current.http.close();
  const failed = (await Promise.allSettled(saving)).filter((outcome) => outcome.status === 'rejected');
  if (run !== current) return;
  run = null;
  if (failed.length > 0) {
    const [{ reason }] = failed;
    saveProblem = reason instanceof OldHostError ? t('network.oldHost') : t('account.saveFailed', { count: failed.length, message: String(reason?.message ?? '') });
  }

  if (sharing !== null) {
    const problem = sharing instanceof OldHostError ? t('network.oldHost') : t('check.snapshotAiFailed', { message: String((sharing as Error).message ?? '') });
    saveProblem = saveProblem === '' ? problem : `${saveProblem} ${problem}`;
  }

  // Only refused devices stay selected, for another password. Locked ones
  // don't: every further attempt keeps them locked.
  const refused = chosen.filter((entry) => entry.result?.state === 'login' || entry.result?.state === 'noAccount');
  chosen.forEach((entry) => { entry.checkbox.checked = refused.includes(entry); });
  renderControls();
  renderMessage();
  if (refused.length > 0) {
    input('device_check_password').value = '';
    renderHttpWarning();
    input('device_check_password').focus();
  }
}

/** FR-2.16: no login, so the devices stay selected for the check. */
async function startNetworkTest(): Promise<void> {
  const chosen = entries.filter((entry) => entry.checkbox.checked);
  if (run !== null || chosen.length === 0) return;
  const current = { controller: new AbortController(), http: new NativeHttp(), total: chosen.length, done: 0 };
  run = current;
  renderControls();
  renderMessage();
  await testNetwork(
    chosen.map((entry) => entry.target),
    (ip, ports) => current.http.probe(ip, ports),
    current.controller.signal,
    (target, result) => {
      if (run !== current) return; // the dialog was closed
      const entry = chosen.find((candidate) => candidate.target === target)!;
      entry.network = result;
      renderEntry(entry);
      if (result.state !== 'waiting' && result.state !== 'running') current.done++;
      renderMessage();
    },
  );
  current.http.close();
  if (run !== current) return;
  run = null;
  renderControls();
  renderMessage();
}

function stop(): void {
  run?.controller.abort();
  run?.http.close(); // ends the requests that are still waiting
}

function onClosed(): void {
  const stopped = run;
  run = null;
  stopped?.controller.abort();
  stopped?.http.close();
  input('device_check_password').value = '';
  saveProblem = '';
  entries = [];
  document.querySelector('#device_check_table tbody')!.replaceChildren();
}

function createEntry(target: CheckTarget): Entry {
  const row = document.createElement('tr');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.setAttribute('aria-label', `${target.name} ${target.ip}`);
  checkbox.addEventListener('change', renderControls);
  row.insertCell().append(checkbox);
  const key = document.createElement('span');
  key.className = 'account-key';
  key.textContent = '🔑';
  key.title = t('account.saved');
  key.hidden = true;
  row.insertCell().append(target.name, key);
  row.insertCell().textContent = target.ip;
  for (let i = 0; i < 9; i++) row.insertCell();
  return { target, checkbox, row, key };
}

function open(targets: CheckTarget[]): void {
  // Nothing is selected at first: a check signs in to every selected device.
  entries = targets.filter((target) => isIpv4(target.ip)).map(createEntry);
  document.querySelector('#device_check_table tbody')!.replaceChildren(...entries.map((entry) => entry.row));
  // Ticked for each check: which pictures leave this computer is no habit.
  input('device_check_snapshot_ai').checked = false;
  const forAiLabel = document.getElementById('device_check_snapshot_ai_label')!;
  forAiLabel.hidden = true;
  void snapshotsAllowed().then((allowed) => { forAiLabel.hidden = !allowed; });
  sorted = null; // as the discovery list, or the devices to fix first
  renderSort();
  renderAccounts();
  renderControls();
  renderMessage();
  dialog.open(input('device_check_all'));
}

/** Ready for a new password for these devices (docs/saved-accounts/ FR-7). */
export function openDeviceCheck(selected: CheckTarget[]): void {
  const isSelected = ({ mac }: CheckTarget): boolean => selected.some((one) => one.mac === mac);
  // The list's filter can hide some of them.
  open([...selected, ...listedDevices().filter((target) => !isSelected(target))]);
  entries.forEach((entry) => { entry.checkbox.checked = isSelected(entry.target); });
  renderControls();
  input('device_check_password').focus();
}

function exportCsv(): void {
  const headers = Array.from(document.querySelectorAll('#device_check_table thead th'), (th) => th.textContent!).slice(1, SNAPSHOT_CELL); // a picture is no text
  const rows = entries.filter(hasResult).map((entry) =>
    [entry.target.name, entry.target.ip, entry.target.mac, ...resultCells(entry.result), networkText(entry).text]);
  downloadCsv(csvFileName('wisenet-device-check', new Date()), toCsv([...headers.slice(0, 2), t('list.macAddress'), ...headers.slice(2)], rows));
}

/** `listed`: the rows the discovery list shows now. */
export function setupDeviceCheck(listed: () => CheckTarget[]): void {
  if (!IS_EXTENSION) return; // the button stays hidden
  dialog = setupDialog('device_check_modal', onClosed);
  listedDevices = listed;
  const opener = button('discovery_check');
  opener.hidden = false;
  opener.addEventListener('click', () => open(listed()));
  input('device_check_all').addEventListener('change', function (this: HTMLInputElement) {
    entries.forEach((entry) => { entry.checkbox.checked = this.checked; });
    renderControls();
  });
  input('device_check_snapshot').addEventListener('change', function (this: HTMLInputElement) {
    if (!this.checked) input('device_check_snapshot_ai').checked = false;
    renderControls();
  });
  document.getElementById('device_check_form')!.addEventListener('submit', (event) => {
    event.preventDefault();
    void start();
  });
  bindRememberCheckbox(input('device_check_remember'));
  input('device_check_remember').addEventListener('change', () => {
    renderAccounts();
    renderHttpWarning();
  });
  input('device_check_password').addEventListener('input', renderHttpWarning);
  button('device_check_forget').addEventListener('click', () => {
    void savedAccounts.forget(entries.filter((entry) => entry.checkbox.checked).map((entry) => entry.target.mac));
  });
  button('device_check_forget_all').addEventListener('click', () => void savedAccounts.forget(null));
  onSavedAccountsChanged(() => {
    renderAccounts();
    renderControls();
  });
  button('device_check_network').addEventListener('click', () => void startNetworkTest());
  button('device_check_stop').addEventListener('click', stop);
  setupTimeSetting((target, value) => {
    const entry = entries.find((one) => one.target === target);
    if (entry?.result?.state !== 'ok') return;
    entry.result = { ...entry.result, readings: { ...entry.result.readings, clock: { state: 'ok', value } } };
    renderEntry(entry);
  });
  setupStandardSettings();
  button('device_check_standard').addEventListener('click', () => void openStandardSettings(backupTargets()));
  setupStorageCalc();
  setupCompatCheck();
  button('device_check_compat').addEventListener('click', () => void openCompatCheck(compatTargets()[0]));
  button('device_check_storage').addEventListener('click', () => void openStorageCalc(videoTargets()));
  button('device_check_time').addEventListener('click', () => openTimeSetting(timeTargets()));
  setupVideoSetting();
  setupSettingsBackup();
  button('device_check_backup').addEventListener('click', () => void openSettingsBackup(backupTargets()));
  button('device_check_video').addEventListener('click', () => void openVideoSetting(videoTargets()));
  document.querySelectorAll('#device_check_table .column-sort').forEach((heading) => {
    heading.addEventListener('click', () => sortBy((heading.parentElement as HTMLTableCellElement).cellIndex));
  });
  button('device_check_export').addEventListener('click', exportCsv);
  onLocaleChanged(() => {
    entries.forEach(renderEntry);
    renderAccounts();
    renderHttpWarning();
    renderMessage();
  });
}
