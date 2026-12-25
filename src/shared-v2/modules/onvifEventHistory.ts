// ONVIF event history -- SRS FR-12.13 (ROADMAP F28). Keeps the events the
// popups (onvifEventToast.ts) show only for a few seconds, for as long as the
// page is open: searchable, and exportable as CSV.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { toCsv } from '../../nodejs/csv';
import { setupDialog, type DialogController } from './dialog';
import { csvFileName, downloadCsv } from './discoveryExport';

export interface OnvifHistoryEntry {
  /** The camera's UtcTime, or the PC's clock when it sent none. */
  at: Date;
  device: string;
  event: string;
  source: string;
  topic: string;
}

const MAX_ENTRIES = 5000;
/** Rows drawn at once; search and export always cover every entry. */
const MAX_ROWS = 300;

const entries: OnvifHistoryEntry[] = [];

const two = (n: number): string => String(n).padStart(2, '0');

function localTime(at: Date): string {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ` +
    `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}

function matching(): OnvifHistoryEntry[] {
  const query = (document.getElementById('event_history_search') as HTMLInputElement).value.trim().toLowerCase();
  // Newest first.
  return entries
    .filter((entry) => query === '' ||
      [localTime(entry.at), entry.device, entry.event, entry.source, entry.topic].join('\n').toLowerCase().includes(query))
    .reverse();
}

let dialog: DialogController;

function render(): void {
  const found = matching();
  const tbody = document.querySelector('#event_history_table tbody')!;
  tbody.replaceChildren(...found.slice(0, MAX_ROWS).map((entry) => {
    const tr = document.createElement('tr');
    [localTime(entry.at), entry.device, entry.event, entry.source].forEach((text) => {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    });
    tr.title = entry.topic;
    return tr;
  }));
  document.getElementById('event_history_info')!.textContent = entries.length === 0
    ? t('history.empty')
    : t('history.count', { shown: found.length, total: entries.length }) +
      (found.length > MAX_ROWS ? ' ' + t('history.newest', { max: MAX_ROWS }) : '');
  (document.getElementById('event_history_export') as HTMLButtonElement).disabled = found.length === 0;
  (document.getElementById('event_history_clear') as HTMLButtonElement).disabled = entries.length === 0;
}

let renderQueued = false;

export function addOnvifHistoryEntry(entry: OnvifHistoryEntry): void {
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.shift();
  // Redrawn at most twice a second, and only while someone is looking.
  if (renderQueued || !dialog.isOpen()) return;
  renderQueued = true;
  setTimeout(() => {
    renderQueued = false;
    if (dialog.isOpen()) render();
  }, 500);
}

function exportCsv(): void {
  const rows = matching().map((entry) =>
    [entry.at.toISOString(), localTime(entry.at), entry.device, entry.event, entry.source, entry.topic]);
  downloadCsv(csvFileName('wisenet-events', new Date()), toCsv(['UTC', 'Local time', 'Device', 'Event', 'Source', 'Topic'], rows));
}

export function setupOnvifEventHistory(): void {
  dialog = setupDialog('event_history_modal');
  const search = document.getElementById('event_history_search') as HTMLInputElement;
  document.getElementById('event_history_button')!.addEventListener('click', () => {
    dialog.open(search);
    render();
  });
  onLocaleChanged(render);
  search.addEventListener('input', render);
  document.getElementById('event_history_export')!.addEventListener('click', exportCsv);
  document.getElementById('event_history_clear')!.addEventListener('click', () => {
    entries.length = 0;
    render();
    search.focus();
  });
}
