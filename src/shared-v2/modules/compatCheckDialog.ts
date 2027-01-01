// The "Compatibility check" dialog -- SRS FR-2.28 (ROADMAP F43). Opened from "Check devices" with one
// device that accepted the login. It only reads; the report is shown before it can be saved.

import { onLocaleChanged, t, type MessageKey } from '../../component/i18n/i18n';
import { checkCompatibility, CHECKS, isLoginRefused, toReport, type CheckResult } from './compatCheck';
import type { CheckTarget } from './deviceCheck';
import { setupDialog, type DialogController } from './dialog';
import { downloadText, fileName } from './discoveryExport';
import { NativeHttp } from './nativeHttp';
import type { Account } from './savedAccounts';
import { deviceUrl, element } from './settingsDialog';

declare var chrome: any;

export interface CompatTarget { target: CheckTarget; account: Account; model: string; firmware: string }

let dialog: DialogController;
let device: CompatTarget | null = null;
let results: CheckResult[] = [];
let run: AbortController | null = null;
let report = '';

function stateText({ state, code, isOptional }: CheckResult): string {
  switch (state) {
    case 'ok': return t('check.ok');
    case 'partial': return t('compat.partial');
    case 'unreadable': return t('compat.unreadable');
    case 'noAnswer': return t('check.unreachable');
    case 'notAsked': return t('check.stopped');
    case 'refused': return isOptional ? t('compat.optional') : t('check.failed', { code: code! });
  }
}

function render(): void {
  const body = element('compat_table').querySelector('tbody')!;
  body.replaceChildren(...CHECKS.map(({ id }, i) => {
    const result = results.find((one) => one.id === id);
    const row = document.createElement('tr');
    if (result !== undefined && !['ok', 'partial'].includes(result.state) && !result.isOptional) row.dataset.state = 'failed';
    const cells = [t(`compat.${id}` as MessageKey), result !== undefined ? stateText(result) : t(run !== null && i === results.length ? 'check.running' : 'check.waiting'), result?.missing.join(', ') ?? ''];
    row.append(...cells.map((text) => Object.assign(document.createElement('td'), { textContent: text })));
    return row;
  }));
  const isDone = run === null && results.length === CHECKS.length;
  const counted = results.filter(({ state, isOptional }) => !isOptional || state === 'ok');
  element('compat_message').textContent = !isDone || device === null ? '' : results.some(isLoginRefused) ? t('compat.stopped')
    : t('compat.summary', { model: device.model, ok: counted.filter(({ state }) => state === 'ok').length, total: counted.length });
  element('compat_save').disabled = !isDone;
  element('compat_report').hidden = !isDone;
  element('compat_report').textContent = isDone ? report : '';
}

export async function openCompatCheck(target: CompatTarget): Promise<void> {
  const own = run = new AbortController();
  [device, results, report] = [target, [], ''];
  render();
  dialog.open(element('compat_modal').querySelector<HTMLElement>('.close-popup')!);
  const http = new NativeHttp();
  const { username, password } = target.account;
  const found = await checkCompatibility((uri, how) => {
    const url = deviceUrl(target.target, uri);
    return how === 'binary' ? http.getBinary(url, username, password) : http.get(url, username, password, how === 'plain' ? null : undefined);
  }, own.signal, (now) => {
    if (run !== own) return;
    results = now;
    render();
  });
  http.close();
  if (run !== own) return; // closed
  run = null;
  results = found;
  report = toReport(found, { model: target.model, firmware: target.firmware, program: String(chrome.runtime.getManifest().version), now: new Date() });
  render();
}

export function setupCompatCheck(): void {
  dialog = setupDialog('compat_modal', () => {
    run?.abort();
    run = null;
    device = null;
  });
  element('compat_save').addEventListener('click', () => downloadText(fileName('wisenet-compatibility', 'json', new Date()), report, 'application/json'));
  onLocaleChanged(() => { if (dialog.isOpen()) render(); });
}
