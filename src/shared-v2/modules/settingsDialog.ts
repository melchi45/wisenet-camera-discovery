// What the dialogs that change settings of devices share -- SRS FR-2.24,
// FR-2.25. Nothing is sent before the user has seen the present and the new
// setting of each device and has confirmed them.
//
// The elements of a dialog are found by `prefix`: `_modal`, `_form`, `_table`,
// `_confirm`, `_apply`, `_stop` and `_message`.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import type { CheckTarget } from './deviceCheck';
import { setupDialog } from './dialog';
import { NativeHttp } from './nativeHttp';
import type { Account } from './savedAccounts';
import { changeSettings, type ChangeOutcome, type SettingChange } from './settingsChange';

export interface SettingRow {
  target: CheckTarget;
  account: Account;
  outcome?: ChangeOutcome | { state: 'running' };
}

export interface SettingsDialogOptions<Row extends SettingRow> {
  prefix: string;
  /** What the user chooses the new setting with. An edit takes the confirmation away. */
  inputs: readonly string[];
  isInputEnabled?(id: string): boolean;
  /** Null while there is no valid choice, and for a row that is left alone. */
  changeOf(row: Row): SettingChange | null;
  /** The text of the cells between the device and the result. */
  cellsOf(row: Row): string[];
  /** What else the result cell says. */
  detailOf?(row: Row): string;
  /** What is wrong with the choice, or what is going on. */
  message(): string;
  notPossibleText(): string;
  onOutcome?(row: Row): void;
  onClosed?(): void;
  onRender?(isRunning: boolean): void;
}

export interface SettingsDialog<Row extends SettingRow> {
  /** False while the last device of an earlier run is not finished. */
  open(rows: Row[], focus: string): boolean;
  setRows(rows: Row[]): void;
  render(): void;
}

export const element = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;

export const deviceUrl = (target: CheckTarget, uri: string): string => {
  const port = Number(target.port);
  return `${target.protocol === 'https' ? 'https' : 'http'}://${target.ip}${port > 0 && port <= 65535 ? ':' + port : ''}${uri}`;
};

export function setupSettingsDialog<Row extends SettingRow>(options: SettingsDialogOptions<Row>): SettingsDialog<Row> {
  const own = (name: string): string => `${options.prefix}_${name}`;
  const confirm = element(own('confirm'));
  const applyButton = element<HTMLButtonElement>(own('apply'));
  const stopButton = element<HTMLButtonElement>(own('stop'));
  let rows: Row[] = [];
  let run: AbortController | null = null;

  /** After a run the table is a report: another change needs the dialog anew. */
  const isDone = (): boolean => run === null && rows.some(({ outcome }) => outcome !== undefined);

  const outcomeText = ({ outcome }: Row): string => {
    switch (outcome?.state) {
      case undefined: return '';
      case 'running': return t('check.running');
      case 'stopped': return t('check.stopped');
      case 'unreachable': return t('check.unreachable');
      case 'failed': return t('check.failed', { code: outcome.code });
      case 'notPossible': return options.notPossibleText();
      default: return t(`time.${outcome!.state}` as 'time.changed');
    }
  };

  const render = (): void => {
    const locked = run !== null || isDone();
    const affected = rows.filter((row) => options.changeOf(row) !== null);
    document.querySelector(`#${own('table')} tbody`)!.replaceChildren(...rows.map((row) => {
      const line = document.createElement('tr');
      if (row.outcome !== undefined) line.dataset.state = row.outcome.state;
      const result = [outcomeText(row), options.detailOf?.(row) ?? ''].filter((part) => part !== '').join(': ');
      [row.target.name, row.target.ip, ...options.cellsOf(row), result].forEach((text) => { line.insertCell().textContent = text; });
      return line;
    }));
    options.inputs.forEach((id) => { element(id).disabled = locked || options.isInputEnabled?.(id) === false; });
    if (affected.length === 0) confirm.checked = false;
    confirm.disabled = locked || affected.length === 0;
    applyButton.textContent = t('time.apply', { count: new Set(affected.map(({ target }) => target)).size });
    applyButton.disabled = locked || !confirm.checked;
    stopButton.disabled = run === null;
    element(own('message')).textContent = options.message();
    options.onRender?.(run !== null);
  };

  const apply = async (): Promise<void> => {
    if (run !== null || isDone() || !confirm.checked) return;
    const chosen = rows;
    const jobs = chosen.flatMap((row) => {
      const change = options.changeOf(row);
      return change === null ? [] : [{ row, target: row.target, change }];
    });
    if (jobs.length === 0) return;
    const current = new AbortController();
    const http = new NativeHttp();
    run = current;
    render();
    await changeSettings(jobs, ({ row, target }, uri) => http.get(deviceUrl(target, uri), row.account.username, row.account.password), current.signal, ({ row }, outcome) => {
      row.outcome = outcome;
      options.onOutcome?.(row);
      if (rows === chosen) render();
    });
    http.close();
    run = null;
    if (!dialog.isOpen()) rows = []; // with their passwords
    render();
  };

  /** The device being changed is finished; the ones after it are left alone. */
  const stop = (): void => run?.abort();

  const dialog = setupDialog(own('modal'), () => {
    stop();
    if (run === null) rows = [];
    options.onClosed?.();
  });
  options.inputs.forEach((id) => {
    element(id).addEventListener('input', () => {
      confirm.checked = false; // it was for the other value
      render();
    });
  });
  confirm.addEventListener('change', render);
  element(own('form')).addEventListener('submit', (event) => {
    event.preventDefault();
    void apply();
  });
  stopButton.addEventListener('click', stop);
  onLocaleChanged(render);

  const setRows = (next: Row[]): void => {
    rows = next;
    render();
  };
  return {
    open(next, focus) {
      if (run !== null) return false;
      confirm.checked = false;
      setRows(next);
      dialog.open(element(focus));
      return true;
    },
    setRows,
    render,
  };
}
