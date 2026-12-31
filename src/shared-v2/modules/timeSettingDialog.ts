// The "Set time" dialog -- SRS FR-2.24 (ROADMAP F14). Opened from "Check
// devices" with devices that have just accepted a login. Nothing is sent before
// the user has seen what changes and has confirmed it.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { parseClock, type CheckTarget, type ClockState } from './deviceCheck';
import { clockText, deviceUrl } from './deviceCheckDialog';
import { setupDialog, type DialogController } from './dialog';
import { NativeHttp } from './nativeHttp';
import type { Account } from './savedAccounts';
import { changeSettings, type ChangeOutcome } from './settingsChange';
import { ntpSetting, parseServers, pcTimeSetting } from './timeSetting';

export interface TimeTarget { target: CheckTarget; account: Account; clock: ClockState }

interface Row extends TimeTarget { outcome?: ChangeOutcome | { state: 'running' } }

let dialog: DialogController;
let rows: Row[] = [];
let run: { controller: AbortController; http: NativeHttp } | null = null;
let onClock: (target: CheckTarget, clock: ClockState) => void = () => {};

const input = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
const button = (id: string): HTMLButtonElement => document.getElementById(id) as HTMLButtonElement;

const usesNtp = (): boolean => input('time_setting_ntp').checked;
const servers = (): string[] | null => parseServers(input('time_setting_servers').value);
/** After a run the table is a report: another change needs the dialog anew. */
const isDone = (): boolean => run === null && rows.some(({ outcome }) => outcome !== undefined);

function newSetting(): string {
  if (!usesNtp()) return `Manual, ${t('time.pc')}`;
  const list = servers();
  return list === null ? '' : `NTP (${list.join(', ')})`;
}

function outcomeText(outcome: Row['outcome']): string {
  switch (outcome?.state) {
    case undefined: return '';
    case 'running': return t('check.running');
    case 'stopped': return t('check.stopped');
    case 'unreachable': return t('check.unreachable');
    case 'failed': return t('check.failed', { code: outcome.code });
    default: return t(`time.${outcome!.state}` as 'time.changed');
  }
}

function render(): void {
  const locked = run !== null || isDone();
  const isValid = !usesNtp() || servers() !== null;
  document.querySelector('#time_setting_table tbody')!.replaceChildren(...rows.map(({ target, clock, outcome }) => {
    const row = document.createElement('tr');
    if (outcome !== undefined) row.dataset.state = outcome.state;
    [target.name, target.ip, clockText(clock), newSetting(), outcomeText(outcome)].forEach((text) => { row.insertCell().textContent = text; });
    return row;
  }));
  [input('time_setting_ntp'), input('time_setting_pc'), input('time_setting_confirm')].forEach((control) => { control.disabled = locked; });
  input('time_setting_servers').disabled = locked || !usesNtp();
  if (!isValid) input('time_setting_confirm').checked = false;
  input('time_setting_confirm').disabled = locked || !isValid;
  button('time_setting_apply').textContent = t('time.apply', { count: rows.length });
  button('time_setting_apply').disabled = locked || !input('time_setting_confirm').checked;
  button('time_setting_stop').disabled = run === null;
  document.getElementById('time_setting_message')!.textContent = isValid ? '' : t('time.invalid');
}

async function apply(): Promise<void> {
  if (run !== null || isDone() || !input('time_setting_confirm').checked) return;
  const list = servers();
  if (usesNtp() && list === null) return;
  const change = usesNtp() ? ntpSetting(list!) : pcTimeSetting();
  const current = { controller: new AbortController(), http: new NativeHttp() };
  run = current;
  const chosen = rows;
  const rowOf = (target: CheckTarget): Row => chosen.find((row) => row.target === target)!;
  render();
  await changeSettings(chosen.map(({ target }) => target), change, (target, uri) => {
    const { username, password } = rowOf(target).account;
    return current.http.get(deviceUrl(target, uri), username, password);
  }, current.controller.signal, (target, outcome) => {
    rowOf(target).outcome = outcome;
    const clock = 'body' in outcome ? parseClock(outcome.body, Date.now()) : undefined;
    if (clock !== undefined) onClock(target, clock);
    if (run === current && rows === chosen) render();
  });
  current.http.close();
  if (run !== current) return;
  run = null;
  if (!dialog.isOpen()) rows = []; // with their passwords
  render();
}

/** The device being changed is finished; the ones after it are left alone. */
const stop = (): void => run?.controller.abort();

export function openTimeSetting(targets: TimeTarget[]): void {
  if (run !== null) return; // closed, but the last device is not finished yet
  rows = targets.map((target) => ({ ...target }));
  input('time_setting_confirm').checked = false;
  render();
  dialog.open(input(usesNtp() ? 'time_setting_servers' : 'time_setting_pc'));
}

/** `changed`: a device's clock after a change. */
export function setupTimeSetting(changed: typeof onClock): void {
  onClock = changed;
  dialog = setupDialog('time_setting_modal', () => {
    stop();
    if (run === null) rows = [];
  });
  const edited = (): void => {
    input('time_setting_confirm').checked = false; // it was for the other value
    render();
  };
  input('time_setting_ntp').addEventListener('change', edited);
  input('time_setting_pc').addEventListener('change', edited);
  input('time_setting_servers').addEventListener('input', edited);
  input('time_setting_confirm').addEventListener('change', render);
  document.getElementById('time_setting_form')!.addEventListener('submit', (event) => {
    event.preventDefault();
    void apply();
  });
  button('time_setting_stop').addEventListener('click', stop);
  onLocaleChanged(render);
}
