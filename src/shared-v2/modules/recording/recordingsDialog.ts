// The "Recordings" dialog (docs/recording/ FR-12), extension only: what was recorded, by
// camera and day, played here and checked against its evidence file. The native host lists
// the files and gives them out while the dialog is open.

import { getLocale, onLocaleChanged, t } from '../../../component/i18n/i18n';
import { setupDialog, type DialogController } from '../dialog';
import { NativeHttp } from '../nativeHttp';
import { getSavedDevices } from '../savedDevicesDialog';
import { state } from '../state';
import { storageIn } from './cameraRecording';
import { parseDash, playDash } from './dashPlayer';
import { checkRecording, type Shown } from './evidenceControl';
import { cameraOf, chosen, isBusy, nextOf, sorted, type Recorded } from './recordedFiles';
import { fileNameOf } from './recorder';
import { evidenceText, reasonOf, timeText } from './recordingControl';
import { openDash, openMp4, type RecordingReader } from './recordingReader';
import { savePart } from './savePart';

declare var chrome: any;

/** Drawn at once; the camera and the day choose among the rest. */
const MAX_ROWS = 500;
const MIN_PART_S = 0.5;

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let dialog: DialogController;
let http: NativeHttp | null = null;
let url = '';
let list: Recorded[] = [];
let listedAt = 0;
let playing: Recorded | null = null;
/** Ends the loading of MPEG-DASH. */
let dash: AbortController | null = null;
/** Of the recording that plays, in seconds. */
let part: { from: number; to: number | null } = { from: 0, to: null };
/** The part that is being saved. */
let saving: { controller: AbortController; done: Promise<void> } | null = null;
/** Raised by each check and by closing: an older one shows nothing any more. */
let run = 0;
/** A line of its own: another recording can be played meanwhile. */
let saved: Shown = { text: () => '', tone: '' };
let message: Shown = { text: () => '', tone: '' };

function put(id: string, { text, tone }: Shown): void {
  const line = byId(id);
  line.textContent = text();
  line.dataset.tone = tone;
}

function tell(next: Shown): void {
  message = next;
  put('recordings_message', next);
}

function show(next: Shown): void {
  saved = next;
  put('recordings_saved', next);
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

function renderPart(): void {
  byId('recordings_part').hidden = playing === null;
  const { from, to } = part;
  byId('recordings_part_time').textContent = `${timeText(from)} – ${to === null ? '…' : timeText(to)}`;
  for (const id of ['recordings_from', 'recordings_to']) byId<HTMLButtonElement>(id).disabled = saving !== null;
  byId<HTMLButtonElement>('recordings_save').disabled = saving !== null || to === null || to - from < MIN_PART_S;
  byId('recordings_save_stop').hidden = saving === null;
}

function stop(): void {
  dash?.abort();
  dash = null;
  playing = null;
  part = { from: 0, to: null };
  renderPart();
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
  renderPart();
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
    const { body } = answer;
    return {
      size: Number(answer.headers.get('Content-Length')),
      pieces: (async function* () {
        const reader = body.getReader();
        try {
          for (let read = await reader.read(); !read.done; read = await reader.read()) {
            if (own !== run) throw new Error('stopped');
            yield read.value;
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      })(),
      close: () => { void body.cancel().catch(() => {}); }, // without it the connection stays, and there are only six
    };
  }, (progress) => { if (own === run) tell(progress); });
  if (own === run) tell(result);
}

async function readerOf(one: Recorded): Promise<RecordingReader> {
  const load = async (name: string, headers: Record<string, string> = {}): Promise<Uint8Array> => {
    const answer = await fetch(baseOf(one) + name, { headers });
    if (answer.status === 416) return new Uint8Array(0); // behind the end
    if (!answer.ok) throw new Error(`${name}: HTTP ${answer.status}`);
    return new Uint8Array(await answer.arrayBuffer());
  };
  if (!one.isFolder) return openMp4((from, to) => load('video', { Range: `bytes=${from}-${to - 1}` }));
  const manifest = parseDash(new TextDecoder().decode(await load('manifest.mpd')));
  if (manifest === null) throw new Error('manifest.mpd');
  return openDash(manifest.tracks, load);
}

/** The clock of the file's name, `seconds` later. */
const clockAt = ({ day, time }: Recorded, seconds: number): Date => new Date(new Date(`${day}T${time}`).getTime() + Math.floor(seconds) * 1000);

async function save(one: Recorded, from: number, to: number, signal: AbortSignal): Promise<void> {
  const host = http!;
  const progress = (done: number): void => show({ text: () => t('recordings.saving', { percent: Math.floor(done * 100) }), tone: '' });
  progress(0);
  try {
    const settings = JSON.parse(localStorage.getItem('wisenet-recording') ?? '{}');
    const details = byId<HTMLInputElement>('recording_evidence').checked ? {
      address: one.address, channel: one.channel, cutFrom: one.name, rangeStart: clockAt(one, from).toISOString(), rangeEnd: clockAt(one, to).toISOString(),
      seconds: to - from, format: 'mp4', program: `Wisenet IP Installer ${chrome.runtime.getManifest().version}`,
    } : null;
    const folder = byId<HTMLInputElement>('recording_folder').value.trim() || String(settings.folder ?? '') || one.folder;
    const recorder = await savePart(await readerOf(one), from, to, storageIn(host, folder, true), fileNameOf(one.address, one.channel, clockAt(one, from)), details, signal, progress);
    const { failure, fileName, bytes, seconds, evidenceError } = recorder;
    if (failure !== null) show({ text: () => reasonOf(failure), tone: 'bad' });
    else if (recorder.files === 0) show({ text: () => t('recording.failed', { reason: '0 s' }), tone: 'bad' });
    else show({ text: () => t('recordings.saved', { file: `${folder}${folder.includes('\\') ? '\\' : '/'}${fileName}`, time: timeText(seconds), size: (bytes / 1e6).toFixed(1) }) + evidenceText(evidenceError), tone: 'good' });
  } catch (error) {
    show({ text: () => t('recording.failed', { reason: String((error as Error)?.message ?? error) }), tone: 'bad' });
  }
}

function startSaving(): void {
  const { from, to } = part;
  if (playing === null || to === null || saving !== null) return;
  const controller = new AbortController();
  const done = save(playing, from, to, controller.signal).finally(() => {
    saving = null;
    renderPart();
  });
  saving = { controller, done };
  renderPart();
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
    const from = http;
    http = null;
    // A part that is being saved is finished first, as far as it came. Closing the port ends the server too.
    saving?.controller.abort();
    void (saving?.done ?? Promise.resolve()).finally(() => from?.close());
    list = [];
    listedAt = 0;
    show({ text: () => '', tone: '' });
  });
  byId('recordings_open').addEventListener('click', () => {
    http = new NativeHttp();
    render();
    dialog.open(byId('recordings_camera'));
    void read();
  });
  byId('recordings_from').addEventListener('click', () => {
    const { currentTime } = byId<HTMLVideoElement>('recordings_video');
    part = { from: currentTime, to: part.to !== null && part.to > currentTime ? part.to : null };
    renderPart();
  });
  byId('recordings_to').addEventListener('click', () => {
    part.to = byId<HTMLVideoElement>('recordings_video').currentTime;
    renderPart();
  });
  byId('recordings_save').addEventListener('click', startSaving);
  byId('recordings_save_stop').addEventListener('click', () => saving?.controller.abort());
  byId('recordings_again').addEventListener('click', () => {
    if (saving !== null) return;
    stop();
    run += 1; // the files get other addresses: a check would miss them
    void read();
  });
  for (const id of ['recordings_camera', 'recordings_day']) byId(id).addEventListener('change', render);
  const video = byId<HTMLVideoElement>('recordings_video');
  video.addEventListener('error', () => { if (playing !== null && video.hasAttribute('src')) cantPlay(playing, video.error?.message); });
  video.addEventListener('ended', () => {
    if (part.from > 0 || part.to !== null || saving !== null) return; // somebody chooses a part
    const next = playing === null ? undefined : nextOf(list, playing);
    if (next !== undefined) play(next);
  });
  onLocaleChanged(() => {
    if (!dialog.isOpen()) return;
    render();
    tell(message);
    show(saved);
  });
}
