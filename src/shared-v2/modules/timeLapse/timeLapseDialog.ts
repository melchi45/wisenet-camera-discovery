// The "Time-lapse" dialog (docs/time-lapse/), extension only: which cameras are pictured
// and how often, and a video of what was kept. background.ts and the native host take the
// pictures, so the setting is in chrome.storage.local and what they tell in chrome.storage.session.

import { getLocale, onLocaleChanged, t, type MessageKey } from '../../../component/i18n/i18n';
import { setupDialog, type DialogController } from '../dialog';
import { NativeHttp, type Lapse } from '../nativeHttp';
import { CodecError } from '../recording/pictureEncoder';
import { storageIn } from '../recording/cameraRecording';
import type { Shown } from '../recording/evidenceControl';
import { fileNameOf } from '../recording/recorder';
import { offerRecordingFolder, reasonOf, timeText } from '../recording/recordingControl';
import { accountKey, onSavedAccountsChanged, savedAccounts } from '../savedAccounts';
import { getSavedDevices } from '../savedDevicesDialog';
import { state } from '../state';
import { picked, picturesPerDay, timeOf, type Picture } from './pictures';
import { saveVideo } from './timeLapseVideo';

declare var chrome: any;

/** Read by background.ts. */
const SETTING_KEY = 'timeLapse';
const STATE_KEY = 'timeLapseStates';
const MAX_CAMERAS = 16;
const INTERVALS = [10, 30, 60, 300, 600, 1800, 3600];
/** 0: all. */
const USES = [0, 60, 300, 600, 1800, 3600, 86_400];

/** `cameras`: MAC address -> channel. */
interface Setting { enabled: boolean; seconds: number; from: string; to: string; folder: string; cameras: Record<string, number> }
interface Told { state: string; at?: number; reason?: string }

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const input = (id: string): HTMLInputElement => byId<HTMLInputElement>(id);

const STATES: Record<string, MessageKey> = {
  waiting: 'lapse.waiting', noAnswer: 'check.unreachable', unsupported: 'lapse.unsupported', refused: 'alerts.refused', locked: 'alerts.locked', unreadable: 'alerts.unreadable', diskFull: 'recording.diskFull',
};

let dialog: DialogController;
let setting: Setting = { enabled: false, seconds: 600, from: '00:00', to: '00:00', folder: '', cameras: {} };
let states: Record<string, Told> = {};
let http: NativeHttp | null = null;
let url = '';
let lapses: Lapse[] = [];
let chosen: Lapse | null = null;
/** Of the chosen days. */
let pictures: Picture[] = [];
/** Raised by each choice: an older answer is not for it. */
let run = 0;
let saving: { controller: AbortController; done: Promise<void> } | null = null;
let message: Shown = { text: () => '', tone: '' };

function tell(next: Shown): void {
  message = next;
  byId('lapse_message').textContent = next.text();
  byId('lapse_message').dataset.tone = next.tone;
}

const failed = (error: unknown): void => tell({
  text: () => (error instanceof CodecError ? t('hide.noCodec', { codec: error.message }) : reasonOf({ error: 'failed', reason: String((error as Error)?.message ?? error) })), tone: 'bad',
});

// ---- The setting ----

const isTime = (value: unknown): value is string => typeof value === 'string' && /^\d\d:\d\d$/.test(value);

function accept(raw: any): void {
  setting = {
    enabled: raw?.enabled === true, seconds: INTERVALS.includes(raw?.seconds) ? raw.seconds : 600, from: isTime(raw?.from) ? raw.from : '00:00', to: isTime(raw?.to) ? raw.to : '00:00',
    folder: typeof raw?.folder === 'string' ? raw.folder : '', cameras: raw?.cameras !== null && typeof raw?.cameras === 'object' ? { ...raw.cameras } : {},
  };
}

function save(change: Partial<Setting>): void {
  setting = { ...setting, ...change };
  chrome.storage.local.set({ [SETTING_KEY]: setting });
  renderSetting();
}

const isSaved = (mac: string): boolean => savedAccounts.has(mac) || savedAccounts.isRefused(mac) || savedAccounts.isLocked(mac);

/** As the discovery list has it now, else the saved devices. */
function nameOf(mac: string): string {
  const row = state.dataSet.find((one: string[]) => accountKey(one[2]) === mac);
  if (row !== undefined) return `${row[0]} (${row[1]})`;
  const device = getSavedDevices().find((one) => accountKey(one.mac) === mac);
  return device === undefined ? mac : `${device.name} (${device.ip})`;
}

/** What beside a camera says how it goes. */
function stateOf(mac: string): Shown {
  if (savedAccounts.isRefused(mac)) return { text: () => t('alerts.refused'), tone: 'bad' };
  if (savedAccounts.isLocked(mac)) return { text: () => t('alerts.locked'), tone: 'bad' };
  if (!setting.enabled || setting.cameras[mac] === undefined) return { text: () => '', tone: '' };
  const told = states[mac];
  if (told === undefined) return { text: () => t('alerts.notFound'), tone: '' };
  const last = told.at === undefined ? '' : t('lapse.last', { time: new Date(told.at).toLocaleString(getLocale()) });
  if (told.state === 'taking') return { text: () => last, tone: 'good' };
  const text = told.state === 'failed' ? (/absolute/.test(told.reason ?? '') ? t('recording.folderMissing') : reasonOf({ error: 'failed', reason: told.reason ?? '' })) : t(STATES[told.state] ?? 'alerts.notFound');
  return { text: () => [text, last].filter((part) => part !== '').join(' · '), tone: told.state === 'waiting' ? '' : 'bad' };
}

function cameraRow(mac: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'lapse-camera';
  const label = document.createElement('label');
  const isChosen = setting.cameras[mac] !== undefined;
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', id: `lapse_camera_${mac.replace(/:/g, '')}`, checked: isChosen });
  box.disabled = !isChosen && Object.keys(setting.cameras).length >= MAX_CAMERAS;
  label.append(box, ` ${nameOf(mac)}`);
  const channel = Object.assign(document.createElement('input'), { type: 'number', min: '1', max: '99', value: String(setting.cameras[mac] ?? 1), id: `${box.id}_channel` });
  const channelLabel = document.createElement('label');
  channelLabel.append(`${t('bookmark.channel')} `, channel);
  const channelOf = (): number => Math.min(99, Math.max(1, Math.round(Number(channel.value)) || 1));
  box.addEventListener('change', () => {
    const cameras = { ...setting.cameras, [mac]: channelOf() };
    if (!box.checked) delete cameras[mac];
    save({ cameras });
  });
  channel.addEventListener('change', () => { if (setting.cameras[mac] !== undefined) save({ cameras: { ...setting.cameras, [mac]: channelOf() } }); });
  const { text, tone } = stateOf(mac);
  const line = Object.assign(document.createElement('span'), { textContent: text() });
  line.dataset.tone = tone;
  row.append(label, channelLabel, line);
  return row;
}

/** "10 minutes" in the language of the page. */
function lengthText(seconds: number): string {
  const [value, unit] = seconds >= 86_400 ? [seconds / 86_400, 'day'] : seconds >= 3600 ? [seconds / 3600, 'hour'] : seconds >= 60 ? [seconds / 60, 'minute'] : [seconds, 'second'];
  return new Intl.NumberFormat(getLocale(), { style: 'unit', unit, unitDisplay: 'long' } as Intl.NumberFormatOptions).format(value);
}

function renderSetting(): void {
  if (!dialog.isOpen()) return;
  input('lapse_enabled').checked = setting.enabled;
  byId<HTMLSelectElement>('lapse_seconds').value = String(setting.seconds);
  for (const [id, value] of [['lapse_from', setting.from], ['lapse_to', setting.to], ['lapse_folder', setting.folder]]) if (document.activeElement !== byId(id)) input(id).value = value;
  byId('lapse_per_day').textContent = t('lapse.perDay', { count: picturesPerDay(setting.seconds, setting.from, setting.to) });
  const macs = [...new Set([...state.dataSet.map((row: string[]) => accountKey(row[2])), ...getSavedDevices().map(({ mac }) => accountKey(mac)), ...Object.keys(setting.cameras)])].filter((mac) => mac !== '' && isSaved(mac));
  const list = byId('lapse_cameras');
  const focused = list.contains(document.activeElement) ? document.activeElement as HTMLInputElement : null;
  if (focused?.type === 'number') return; // someone types
  const hint = document.createElement('p');
  hint.textContent = states.host?.state === 'old' ? t('network.oldHost') : macs.length === 0 ? t('alerts.none') : '';
  list.replaceChildren(...macs.map(cameraRow), ...(hint.textContent === '' ? [] : [hint]));
  if (focused !== null) document.getElementById(focused.id)?.focus();
}

// ---- What was kept, and a video of it ----

const nameOfLapse = ({ mac, channel }: Lapse): string => `${nameOf(mac)} · ${t('multi.channel', { channel })}`;
const dayText = (day: string): string => new Date(`${day}T00:00`).toLocaleDateString(getLocale());
const usedPictures = (): Picture[] => picked(pictures, Number(byId<HTMLSelectElement>('lapse_use').value));

function lapseRow(lapse: Lapse): HTMLTableRowElement {
  const row = document.createElement('tr');
  const { days } = lapse;
  for (const text of [nameOfLapse(lapse), [...new Set([days[0].day, days[days.length - 1].day])].map(dayText).join(' – '), days.reduce((sum, { count }) => sum + count, 0).toLocaleString(getLocale())]) row.insertCell().textContent = text;
  row.cells[0].title = lapse.folder;
  const make = Object.assign(document.createElement('button'), { type: 'button', textContent: t('lapse.make') });
  make.addEventListener('click', () => choose(lapse));
  row.insertCell().append(make);
  return row;
}

function renderLapses(): void {
  byId('lapse_table').hidden = lapses.length === 0;
  byId<HTMLTableElement>('lapse_table').tBodies[0].replaceChildren(...lapses.map(lapseRow));
  byId('lapse_make').hidden = chosen === null;
  if (chosen !== null) byId('lapse_chosen').textContent = nameOfLapse(chosen);
  renderLength();
}

function renderLength(): void {
  const count = usedPictures().length;
  byId('lapse_length').textContent = t('lapse.length', { count, time: timeText(count / Number(byId<HTMLSelectElement>('lapse_speed').value)) });
  byId<HTMLButtonElement>('lapse_save').disabled = saving !== null || count === 0;
  byId('lapse_stop').hidden = saving === null;
}

function renderChoices(): void {
  for (const [id, values] of [['lapse_seconds', INTERVALS], ['lapse_use', USES]] as const) {
    const select = byId<HTMLSelectElement>(id);
    const before = select.value;
    select.replaceChildren(...values.map((value) => new Option(value === 0 ? t('lapse.all') : lengthText(value), String(value))));
    if (before !== '') select.value = before;
  }
}

/** All its days at first. */
function choose(lapse: Lapse): void {
  chosen = lapse;
  const { days } = lapse;
  for (const [id, day] of [['lapse_first', days[0].day], ['lapse_last', days[days.length - 1].day]]) Object.assign(input(id), { value: day, min: days[0].day, max: days[days.length - 1].day });
  renderLapses();
  void readPictures();
}

async function readPictures(): Promise<void> {
  const own = ++run;
  const lapse = chosen;
  if (lapse === null) return;
  const [first, last] = [input('lapse_first').value, input('lapse_last').value];
  const found: Picture[] = [];
  try {
    for (const { day } of lapse.days.filter((one) => one.day >= first && one.day <= last)) {
      const names = await (await fetch(`${url}${lapse.id}/${day}`)).json() as string[];
      if (own !== run) return;
      found.push(...names.map((name) => ({ day, name })));
    }
  } catch (error) {
    if (own === run) failed(error);
    return;
  }
  pictures = found;
  const newest = found[found.length - 1];
  const image = byId<HTMLImageElement>('lapse_picture');
  image.hidden = newest === undefined;
  if (newest !== undefined) image.src = `${url}${lapse.id}/${newest.day}/${newest.name}`;
  renderLength();
}

function startSaving(): void {
  const [host, lapse, used] = [http, chosen, usedPictures()];
  if (host === null || lapse === null || used.length === 0 || saving !== null) return;
  const controller = new AbortController();
  const withTime = input('lapse_time').checked;
  const progress = (part: number): void => tell({ text: () => t('recordings.saving', { percent: Math.floor(part * 100) }), tone: '' });
  progress(0);
  const from = url;
  const row = state.dataSet.find((one: string[]) => accountKey(one[2]) === lapse.mac);
  const address = row?.[1] ?? getSavedDevices().find((one) => accountKey(one.mac) === lapse.mac)?.ip ?? lapse.mac;
  const folder = lapse.folder.replace(/[\\/][^\\/]+$/, '');
  const load = async ({ day, name }: Picture): Promise<Blob> => {
    const answer = await fetch(`${from}${lapse.id}/${day}/${name}`);
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    return answer.blob();
  };
  const work = async (): Promise<void> => {
    const { recorder: { failure, files, fileName, bytes, seconds }, skipped } = await saveVideo(used, load, storageIn(host, folder, true), `${fileNameOf(address, String(lapse.channel), timeOf(used[0]))}_timelapse`,
      { perSecond: Number(byId<HTMLSelectElement>('lapse_speed').value), textOf: (picture) => (withTime ? timeOf(picture).toLocaleString(getLocale()) : '') }, controller.signal, progress);
    const left = (): string => (skipped === 0 ? '' : `\n${t('lapse.skipped', { count: skipped })}`);
    if (failure !== null) tell({ text: () => reasonOf(failure), tone: 'bad' });
    else if (files === 0) tell({ text: () => t('recording.failed', { reason: '0 s' }) + left(), tone: 'bad' });
    else tell({ text: () => t('recordings.saved', { file: `${folder}${folder.includes('\\') ? '\\' : '/'}${fileName}`, time: timeText(seconds), size: (bytes / 1e6).toFixed(1) }) + left(), tone: skipped === 0 ? 'good' : 'bad' });
  };
  const done = work().catch(failed).finally(() => {
    saving = null;
    renderLength();
  });
  saving = { controller, done };
  renderLength();
}

async function read(): Promise<void> {
  const host = http;
  if (host === null || saving !== null) return;
  run += 1;
  chosen = null;
  pictures = [];
  lapses = [];
  tell({ text: () => '', tone: '' });
  try {
    if (setting.folder !== '') {
      const told = await host.timeLapses(setting.folder);
      if (host !== http) return; // closed
      ({ url, lapses } = told);
    }
    byId('lapse_empty').hidden = lapses.length > 0;
  } catch (error) {
    if (host !== http) return;
    byId('lapse_empty').hidden = true;
    if (/absolute/.test(String(error))) tell({ text: () => t('recording.folderMissing'), tone: 'bad' });
    else failed(error);
  }
  renderLapses();
}

async function open(): Promise<void> {
  http = new NativeHttp();
  renderChoices();
  dialog.open(byId('lapse_enabled'));
  renderSetting();
  renderLapses();
  if (setting.folder === '') {
    await offerRecordingFolder().catch(() => {}); // read() tells what is wrong with the host
    const folder = input('recording_folder').value.trim();
    if (setting.folder === '' && folder !== '') save({ folder });
  }
  await read();
}

/** Without the extension's storage nobody would take the pictures, and an error here would stop the rest of the page. */
export function setupTimeLapse(): void {
  byId('lapse_open').hidden = true;
  if (!chrome.storage?.local || !chrome.storage.session) return;
  byId('lapse_open').hidden = false;
  dialog = setupDialog('lapse_modal', () => {
    run += 1;
    const host = http;
    http = null;
    // As for a part of a recording: what came so far is finished first.
    saving?.controller.abort();
    void (saving?.done ?? Promise.resolve()).finally(() => host?.close());
    byId('lapse_picture').removeAttribute('src');
    chosen = null;
  });
  byId('lapse_open').addEventListener('click', () => void open());
  byId('lapse_again').addEventListener('click', () => void read());
  input('lapse_enabled').addEventListener('change', () => save({ enabled: input('lapse_enabled').checked }));
  byId('lapse_seconds').addEventListener('change', () => save({ seconds: Number(byId<HTMLSelectElement>('lapse_seconds').value) }));
  for (const [id, key] of [['lapse_from', 'from'], ['lapse_to', 'to']] as const) input(id).addEventListener('change', () => { if (isTime(input(id).value)) save({ [key]: input(id).value }); });
  input('lapse_folder').addEventListener('change', () => {
    save({ folder: input('lapse_folder').value.trim() });
    void read();
  });
  for (const id of ['lapse_first', 'lapse_last']) byId(id).addEventListener('change', () => void readPictures());
  for (const id of ['lapse_use', 'lapse_speed']) byId(id).addEventListener('change', renderLength);
  byId('lapse_save').addEventListener('click', startSaving);
  byId('lapse_stop').addEventListener('click', () => saving?.controller.abort());

  chrome.storage.local.get({ [SETTING_KEY]: null }, (data: any) => { accept(data[SETTING_KEY]); renderSetting(); });
  chrome.storage.session.get({ [STATE_KEY]: {} }, (data: any) => { states = data[STATE_KEY] ?? {}; renderSetting(); });
  chrome.storage.onChanged.addListener((changes: any, area: string) => {
    if (area === 'local' && SETTING_KEY in changes) accept(changes[SETTING_KEY].newValue);
    else if (area === 'session' && STATE_KEY in changes) states = changes[STATE_KEY].newValue ?? {};
    else return;
    renderSetting();
  });
  onSavedAccountsChanged(renderSetting);
  // The list grows with every answer of a search.
  let timer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('discover', () => { clearTimeout(timer); timer = setTimeout(renderSetting, 300); });
  onLocaleChanged(() => {
    if (!dialog.isOpen()) return;
    renderChoices();
    renderSetting();
    renderLapses();
    tell(message);
  });
}
