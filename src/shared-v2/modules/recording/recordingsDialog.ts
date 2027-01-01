// The "Recordings" dialog (docs/recording/ FR-12), extension only: what was recorded, by
// camera and day, played here and checked against its evidence file. The native host lists
// the files and gives them out while the dialog is open.

import { getLocale, onLocaleChanged, t } from '../../../component/i18n/i18n';
import { setupDialog, type DialogController } from '../dialog';
import { NativeHttp } from '../nativeHttp';
import { getSavedDevices } from '../savedDevicesDialog';
import { state } from '../state';
import { playDash } from './dashPlayer';
import { checkRecording, type Shown } from './evidenceControl';
import { cameraOf, chosen, isBusy, nextOf, sorted, type Recorded } from './recordedFiles';

/** Drawn at once; the camera and the day choose among the rest. */
const MAX_ROWS = 500;

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let dialog: DialogController;
let http: NativeHttp | null = null;
let url = '';
let list: Recorded[] = [];
let listedAt = 0;
let playing: Recorded | null = null;
/** Ends the loading of MPEG-DASH. */
let dash: AbortController | null = null;
/** Raised by each check and by closing: an older one shows nothing any more. */
let run = 0;
let message: Shown = { text: () => '', tone: '' };

function tell(next: Shown): void {
  message = next;
  const line = byId('recordings_message');
  line.textContent = next.text();
  line.dataset.tone = next.tone;
}

/** The name that the list of devices has for the address now. */
function nameOf(address: string): string {
  const row = state.dataSet.find((one: string[]) => one[1] === address);
  return String(row?.[0] ?? '') || getSavedDevices().find(({ ip }) => ip === address)?.name || '';
}

const cameraText = ({ address, channel }: Recorded): string => `${[nameOf(address), address].filter((part) => part !== '').join(' ')} · ${t('multi.channel', { channel })}`;
const filtered = (): Recorded[] => chosen(list, byId<HTMLSelectElement>('recordings_camera').value, byId<HTMLInputElement>('recordings_day').value);
const baseOf = ({ id }: Recorded): string => `${url}${id}/`;

function button(text: string, act: () => void): HTMLButtonElement {
  const made = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
  made.addEventListener('click', act);
  return made;
}

function rowOf(one: Recorded): HTMLTableRowElement {
  const row = document.createElement('tr');
  row.dataset.recording = one.id;
  row.classList.toggle('playing', one.id === playing?.id);
  const isoTime = new Date(`${one.day}T${one.time}`);
  for (const text of [cameraText(one), Number.isNaN(isoTime.getTime()) ? `${one.day} ${one.time}` : isoTime.toLocaleString(getLocale()),
    [one.size === null ? 'MPEG-DASH' : `${(one.size / 1e6).toFixed(1)} MB`, isBusy(one, listedAt) ? t('recordings.busy') : ''].filter((part) => part !== '').join(' · ')]) row.insertCell().textContent = text;
  row.cells[0].title = `${one.folder}${one.folder.includes('\\') ? '\\' : '/'}${one.name}`;
  row.insertCell().append(button(t('player.play'), () => play(one)), ...(one.hasEvidence ? [button(t('recordings.check'), () => void check(one))] : []));
  return row;
}

function render(): void {
  const select = byId<HTMLSelectElement>('recordings_camera');
  const before = select.value;
  const cameras = new Map(list.map((one) => [cameraOf(one), cameraText(one)]));
  select.replaceChildren(new Option(t('recordings.allCameras'), ''), ...[...cameras].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true })).map(([value, text]) => new Option(text, value)));
  select.value = cameras.has(before) ? before : '';
  const shown = filtered();
  byId<HTMLTableElement>('recordings_table').tBodies[0].replaceChildren(...shown.slice(0, MAX_ROWS).map(rowOf));
  byId('recordings_count').textContent = shown.length > MAX_ROWS ? t('recordings.more', { shown: MAX_ROWS, count: shown.length }) : t('recordings.count', { count: shown.length });
  byId('recordings_empty').hidden = list.length > 0 || listedAt === 0;
}

function stop(): void {
  dash?.abort();
  dash = null;
  playing = null;
  const video = byId<HTMLVideoElement>('recordings_video');
  video.removeAttribute('src');
  video.load(); // ends the request of the file
  video.hidden = true;
}

function cantPlay(one: Recorded, error: unknown): void {
  if (playing !== one) return;
  tell({ text: () => t('recordings.cantPlay', { file: one.name, reason: String((error as Error)?.message ?? error ?? '') }), tone: 'bad' });
}

function play(one: Recorded): void {
  stop();
  run += 1; // the line is for the video now
  playing = one;
  tell({ text: () => `${cameraText(one)} · ${one.day} ${one.time}`, tone: '' });
  const video = byId<HTMLVideoElement>('recordings_video');
  video.hidden = false;
  if (one.isFolder) {
    dash = new AbortController();
    const { signal } = dash;
    playDash(video, baseOf(one), signal, (error) => cantPlay(one, error)).catch((error) => { if (!signal.aborted) cantPlay(one, error); });
  } else video.src = `${baseOf(one)}video`;
  video.play().catch(() => {}); // 'error' tells it
  document.querySelectorAll<HTMLElement>('#recordings_table tr[data-recording]').forEach((row) => row.classList.toggle('playing', row.dataset.recording === one.id));
}

async function check(one: Recorded): Promise<void> {
  const own = ++run;
  const text = await fetch(`${baseOf(one)}evidence`).then((answer) => (answer.ok ? answer.text() : null), () => null);
  const result = await checkRecording(text, async (name) => {
    const answer = await fetch(baseOf(one) + (one.isFolder ? encodeURIComponent(name) : name === one.name ? 'video' : 'none'));
    if (!answer.ok || answer.body === null) return null;
    const reader = answer.body.getReader();
    return {
      size: Number(answer.headers.get('Content-Length')),
      pieces: (async function* () {
        try {
          for (let read = await reader.read(); !read.done; read = await reader.read()) {
            if (own !== run) throw new Error('stopped');
            yield read.value;
          }
        } finally {
          void reader.cancel().catch(() => {});
        }
      })(),
    };
  }, (progress) => { if (own === run) tell(progress); });
  if (own === run) tell(result);
}

async function read(): Promise<void> {
  const from = http;
  if (from === null) return;
  tell({ text: () => t('check.running'), tone: '' });
  try {
    const told = await from.recordings(byId<HTMLInputElement>('recording_folder').value.trim());
    if (from !== http) return; // closed
    ({ url } = told);
    list = sorted(told.recordings);
    listedAt = Date.now();
    tell({ text: () => '', tone: '' });
  } catch (error) {
    if (from !== http) return;
    const reason = String((error as Error)?.message ?? error);
    tell({ text: () => (/^unknown command|older/.test(reason) ? t('network.oldHost') : t('recording.failed', { reason })), tone: 'bad' });
  }
  render();
}

export function setupRecordings(): void {
  dialog = setupDialog('recordings_modal', () => {
    stop();
    run += 1;
    http?.close(); // ends the server too
    http = null;
    list = [];
    listedAt = 0;
  });
  byId('recordings_open').addEventListener('click', () => {
    http = new NativeHttp();
    render();
    dialog.open(byId('recordings_camera'));
    void read();
  });
  byId('recordings_again').addEventListener('click', () => {
    stop(); // the files get other addresses
    void read();
  });
  for (const id of ['recordings_camera', 'recordings_day']) byId(id).addEventListener('change', render);
  const video = byId<HTMLVideoElement>('recordings_video');
  video.addEventListener('error', () => { if (playing !== null && video.hasAttribute('src')) cantPlay(playing, video.error?.message); });
  video.addEventListener('ended', () => {
    const next = playing === null ? undefined : nextOf(list, playing);
    if (next !== undefined) play(next);
  });
  onLocaleChanged(() => {
    if (!dialog.isOpen()) return;
    render();
    tell(message);
  });
}
