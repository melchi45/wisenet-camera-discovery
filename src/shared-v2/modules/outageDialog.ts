// The "Outages" dialog -- SRS FR-2.31 (ROADMAP F48), extension only. The native host keeps the history
// (nodejs/outageLog.ts) while the browser runs; here it is switched on, summed up and saved as a report.

import { getLocale, onLocaleChanged, t } from '../../component/i18n/i18n';
import { toCsv } from '../../nodejs/csv';
import { emptyLog, summarize, type Log, type Outage, type Summary } from '../../nodejs/outageLog';
import { setupDialog, type DialogController } from './dialog';
import { csvFileName, downloadCsv, downloadText, fileName } from './discoveryExport';
import { NativeHttp } from './nativeHttp';
import { buildOutageReport } from './outageReport';

declare var IS_EXTENSION: boolean;
declare var chrome: any;

/** Read by background.ts. */
const SETTING_KEY = 'outageHistory';
const DAY_MS = 24 * 3600_000;
const DAYS = [1, 7, 30, 90, 365];
const READ_AGAIN_MS = 60_000;
/** Rows drawn at once; the files have all. */
const MAX_ROWS = 300;

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;

let dialog: DialogController;
let log: Log = emptyLog();
let isOldHost = false;
let timer = 0;

const timeText = (at: number): string => new Date(at).toLocaleString(getLocale());
const durationText = (ms: number): string => t('outage.durationText', { h: Math.floor(Math.round(ms / 60_000) / 60), m: Math.round(ms / 60_000) % 60 });
/** Never 100% when there was an outage. */
const percentText = (availability: number | null): string => (availability === null ? '' : `${(Math.floor(availability * 100_000) / 1000).toLocaleString(getLocale(), { maximumFractionDigits: 3 })}%`);

function lastRound(): number {
  return log.periods.at(-1)?.[1] ?? 0;
}

const fromText = ({ from, isOpenStart }: Outage): string => (isOpenStart ? `${timeText(from)} (${t('outage.before')})` : timeText(from));
const toText = ({ to, isOpenEnd }: Outage): string => (to === null ? t('outage.goesOn') : isOpenEnd ? `${timeText(to)} (${t('outage.after')})` : timeText(to));

interface Line { at: number; cells: string[] }

/** Outages and changed addresses, newest first: name, IP, from, to, duration. */
function linesOf(devices: readonly Summary[]): Line[] {
  return devices.flatMap(({ name, ip, outages, addresses }) => [
    ...outages.map((outage): Line => ({ at: outage.from, cells: [name, ip, fromText(outage), toText(outage), durationText((outage.to ?? lastRound()) - outage.from)] })),
    ...addresses.map(({ at, from, to }): Line => ({ at, cells: [name, ip, timeText(at), t('outage.address', { from, to }), ''] })),
  ]).sort((a, b) => b.at - a.at);
}

const cellsOf = ({ name, ip, availability, outages, down, longest, isDown }: Summary): string[] => [
  name, ip, percentText(availability), String(outages.length), outages.length === 0 ? '' : durationText(down), outages.length === 0 ? '' : durationText(longest),
  isDown ? t('outage.now') : outages.length === 0 ? t('outage.none') : ''];

function shown(): { start: number; end: number; watched: number; devices: Summary[] } {
  const end = Date.now();
  const start = end - Number(byId('outage_time').value) * DAY_MS;
  return { start, end, ...summarize(log, start, end) };
}

const summaryText = ({ start, end, watched, devices }: ReturnType<typeof shown>): string => t('outage.summary', {
  watched: durationText(watched), total: durationText(end - start), count: devices.length, down: devices.filter(({ outages }) => outages.length > 0).length });

function fill(id: string, rows: string[][]): void {
  byId(id).querySelector('tbody')!.replaceChildren(...rows.map((cells) => {
    const row = document.createElement('tr');
    row.append(...cells.map((text) => Object.assign(document.createElement('td'), { textContent: text })));
    return row;
  }));
}

function render(): void {
  const now = shown();
  const lines = linesOf(now.devices);
  fill('outage_table', now.devices.map(cellsOf));
  byId('outage_table').querySelectorAll('tbody tr').forEach((row, i) => { (row as HTMLElement).dataset.level = now.devices[i].isDown ? 'down' : now.devices[i].outages.length > 0 ? 'attention' : 'ok'; });
  fill('outage_list', lines.slice(0, MAX_ROWS).map(({ cells }) => cells));
  byId('outage_list_part').hidden = lines.length === 0;
  byId('outage_message').textContent = isOldHost ? t('outage.oldHost') : now.watched === 0 && now.devices.length === 0 ? t('outage.empty') : summaryText(now);
  for (const id of ['outage_csv', 'outage_report']) byId(id).disabled = now.devices.length === 0;
  byId('outage_clear').disabled = log.periods.length === 0;
}

const HEADERS = (): string[] => [t('device.name'), t('list.ipAddress')];

function saveReport(): void {
  const now = shown();
  const title = t('outage.report');
  downloadText(fileName('wisenet-outages', 'html', new Date()), buildOutageReport({
    lang: getLocale(), title, lines: [`${timeText(now.start)} – ${timeText(now.end)}`, summaryText(now)], hint: t('outage.hint'), listTitle: t('outage.list'),
    summaryHead: [...HEADERS(), t('outage.availability'), t('outage.count'), t('outage.total'), t('outage.longest'), t('site.state')], summary: now.devices.map(cellsOf),
    listHead: [...HEADERS(), t('outage.from'), t('outage.to'), t('outage.duration')], list: linesOf(now.devices).map(({ cells }) => cells),
  }), 'text/html');
}

const saveCsv = (): void => downloadCsv(csvFileName('wisenet-outages', new Date()), toCsv([...HEADERS(), t('outage.from'), t('outage.to'), t('outage.duration')], linesOf(shown().devices).map(({ cells }) => cells)));

async function read(isClearing = false): Promise<void> {
  const http = new NativeHttp();
  try {
    log = await http.outages(isClearing);
    isOldHost = false;
  } catch {
    isOldHost = true;
  }
  http.close();
  if (dialog.isOpen()) render();
}

export function setupOutages(): void {
  if (!IS_EXTENSION || typeof chrome === 'undefined' || !chrome.storage?.local) return; // the button stays hidden
  dialog = setupDialog('outage_modal', () => window.clearInterval(timer));
  const keep = byId('outage_keep');
  const select = byId<HTMLSelectElement>('outage_time');
  const fillTimes = (): void => {
    const before = select.value || '7';
    select.replaceChildren(...DAYS.map((days) => new Option(days === 1 ? t('outage.day') : t('outage.days', { n: days }), String(days))));
    select.value = before;
  };
  fillTimes();
  select.addEventListener('change', render);
  keep.addEventListener('change', () => { chrome.storage.local.set({ [SETTING_KEY]: keep.checked }); });
  byId('outage_csv').addEventListener('click', saveCsv);
  byId('outage_report').addEventListener('click', saveReport);
  byId('outage_clear').addEventListener('click', () => { if (window.confirm(t('outage.clearAsk'))) void read(true); });
  const opener = byId('discovery_outages');
  opener.hidden = false;
  opener.addEventListener('click', () => {
    chrome.storage.local.get({ [SETTING_KEY]: false }, (data: any) => { keep.checked = data[SETTING_KEY] === true; });
    render();
    dialog.open(keep);
    void read();
    timer = window.setInterval(() => void read(), READ_AGAIN_MS);
  });
  onLocaleChanged(() => {
    fillTimes();
    render();
  });
}
