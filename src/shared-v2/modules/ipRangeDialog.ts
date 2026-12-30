// The "Search IP range" dialog -- SRS FR-2.20 (ROADMAP F8), extension only. The
// rules are in ipRange.ts; chosen devices become saved devices (FR-2.13).

import { t } from '../../component/i18n/i18n';
import { setupDialog, type DialogController } from './dialog';
import { createEl } from './helpers';
import { addressesOf, searchRange, type Candidate } from './ipRange';
import { NativeHttp } from './nativeHttp';
import { OldHostError } from './networkTest';
import { addSavedDevices } from './savedDevicesDialog';

declare var IS_EXTENSION: boolean;

const RANGE_KEY = 'wisenet-ip-range';
/** The line is a live region, and a large range has thousands of answers. */
const PROGRESS_MS = 500;

let dialog: DialogController;
let run: { controller: AbortController; http: NativeHttp } | null = null;
let found: { candidate: Candidate; checkbox: HTMLInputElement }[] = [];

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;
const showMessage = (text: string): void => { byId('ip_range_message').textContent = text; };

function renderControls(): void {
  byId('ip_range_first').disabled = run !== null;
  byId('ip_range_last').disabled = run !== null;
  byId<HTMLButtonElement>('ip_range_start').disabled = run !== null;
  byId<HTMLButtonElement>('ip_range_stop').disabled = run === null;
  const chosen = found.filter(({ checkbox }) => checkbox.checked).length;
  byId<HTMLButtonElement>('ip_range_add').disabled = run !== null || chosen === 0;
  byId('ip_range_results').hidden = found.length === 0;
  const all = byId('ip_range_all');
  all.checked = chosen > 0 && chosen === found.length;
  all.indeterminate = chosen > 0 && !all.checked;
}

function addResult(candidate: Candidate): void {
  // Not ticked: the answer does not prove a Wisenet camera.
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.setAttribute('aria-label', candidate.ip);
  found.push({ candidate, checkbox });
  const row = createEl('tr', {});
  [checkbox, candidate.ip, candidate.protocol, candidate.realm].forEach((content) => {
    const cell = createEl('td', {});
    cell.append(content);
    row.append(cell);
  });
  byId('ip_range_results').querySelector('tbody')!.append(row);
}

function clearResults(): void {
  found = [];
  byId('ip_range_results').querySelector('tbody')!.replaceChildren();
}

async function start(isListed: (ip: string) => boolean): Promise<void> {
  if (run !== null) return;
  const [first, last] = [byId('ip_range_first').value, byId('ip_range_last').value];
  const addresses = addressesOf(first, last);
  if (addresses === null) {
    showMessage(t('range.invalid'));
    byId('ip_range_first').focus();
    return;
  }
  try { localStorage.setItem(RANGE_KEY, JSON.stringify([first.trim(), last.trim()])); } catch { /* storage blocked */ }
  clearResults();
  const http = new NativeHttp(); // its own process, so that Stop ends the requests
  const current = { controller: new AbortController(), http };
  run = current;
  let asked = 0;
  let shownAt = 0;
  let listed = 0;
  const showProgress = (): void => {
    if (Date.now() - shownAt < PROGRESS_MS) return;
    shownAt = Date.now();
    showMessage(t('range.progress', { done: asked, total: addresses.length }));
  };
  renderControls();
  showProgress();
  let problem = '';
  try {
    await searchRange(addresses, (ip, ports) => http.probe(ip, ports), (url) => http.ask(url), current.controller.signal, (candidate) => {
      asked++;
      if (candidate !== null) {
        if (isListed(candidate.ip)) listed++;
        else addResult(candidate);
        renderControls();
      }
      showProgress();
    });
  } catch (error) {
    problem = error instanceof OldHostError ? t('network.oldHost') : String((error as Error)?.message ?? error);
  }
  http.close();
  if (run !== current) return; // stopped or closed
  run = null;
  showMessage(problem !== '' ? problem : t('range.result', { count: found.length, listed }));
  renderControls();
}

function stop(): void {
  if (run === null) return;
  const { controller, http } = run;
  run = null;
  controller.abort();
  http.close();
  showMessage(t('check.stopped'));
  renderControls();
}

function addChosen(): void {
  const chosen = found.filter(({ checkbox }) => checkbox.checked);
  const isStored = addSavedDevices(chosen.map(({ candidate: { ip, port, protocol } }) => (
    { name: '', ip, mac: '', port, url: '', protocol, site: '', note: '' })));
  if (isStored) dialog.close();
  else showMessage(t('saved.storageFailed'));
}

/** `isListed`: whether the discovery list has this address already. */
export function setupIpRange(isListed: (ip: string) => boolean): void {
  if (!IS_EXTENSION) return;
  dialog = setupDialog('ip_range_modal', stop);
  const button = byId<HTMLButtonElement>('discovery_ip_range');
  button.hidden = false;
  button.addEventListener('click', () => {
    clearResults();
    showMessage('');
    renderControls();
    dialog.open(byId('ip_range_first'));
  });
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RANGE_KEY) ?? 'null');
    if (Array.isArray(stored)) ['ip_range_first', 'ip_range_last'].forEach((id, i) => { byId(id).value = String(stored[i] ?? ''); });
  } catch { /* storage blocked, or not ours */ }
  byId('ip_range_form').addEventListener('submit', (event) => {
    event.preventDefault();
    void start(isListed);
  });
  byId('ip_range_stop').addEventListener('click', stop);
  byId('ip_range_add').addEventListener('click', addChosen);
  byId('ip_range_all').addEventListener('change', function (this: HTMLInputElement) {
    found.forEach(({ checkbox }) => { checkbox.checked = this.checked; });
    renderControls();
  });
  byId('ip_range_results').addEventListener('change', renderControls);
}
