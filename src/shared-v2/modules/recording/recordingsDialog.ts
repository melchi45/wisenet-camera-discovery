// The "Recordings" dialog (docs/recording/ FR-12), extension only: what was recorded, by
// camera and day, played here and checked against its evidence file. The native host lists
// the files and gives them out while the dialog is open.

import { getLocale, onLocaleChanged, t } from '../../../component/i18n/i18n';
import { setupDialog, type DialogController } from '../dialog';
import { NativeHttp } from '../nativeHttp';
import { getSavedDevices } from '../savedDevicesDialog';
import { state } from '../state';
import { CLASS_NAMES, type ClassName } from '../analysis/detections';
import { currentSettings, pauseForView } from '../analysis/analysisControl';
import { analyzeRecording } from '../analysis/analyzeRecording';
import { rulesOf } from '../analysis/rulesPanel';
import { searched, type Seen } from '../analysis/seenLog';
import { forgetSeen, replaceSeen, seenBetween } from '../analysis/seenStore';
import { forgetCounts, putCounts } from '../analysis/usualStore';
import { storageIn } from './cameraRecording';
import { parseDash, playDash } from './dashPlayer';
import { checkRecording, PEOPLE_HIDDEN, type Shown } from './evidenceControl';
import { findToHide, saveHidden } from './hiddenCopy';
import { closeHidePanel, hideChoice, setupHidePanel, showHidePanel } from './hidePanel';
import { CodecError } from './pictureEncoder';
import { cameraOf, chosen, isBusy, nextOf, recordingAt, sorted, startOf, type Recorded } from './recordedFiles';
import { fileNameOf, type Recorder, type Storage } from './recorder';
import { evidenceText, reasonOf, timeText } from './recordingControl';
import { openDash, openMp4, type RecordingReader } from './recordingReader';
import { savePart } from './savePart';

declare var chrome: any;

/** Drawn at once; the camera and the day choose among the rest. */
const MAX_ROWS = 500;
const MIN_PART_S = 0.5;
/** Begins a little before somebody was seen. */
const BEFORE_S = 3;
const DAY_MS = 86_400_000;
/** Searched without a day. */
const SEARCH_DAYS = 7;
/** Names of the recordings that were analyzed here. */
const ANALYZED_KEY = 'wisenet-analyzed-recordings';
const MAX_ANALYZED = 5000;

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let dialog: DialogController;
let http: NativeHttp | null = null;
let url = '';
let list: Recorded[] = [];
let listedAt = 0;
/** What the video analysis saw in the chosen days (docs/video-analysis/ FR-11). */
let seen: Seen[] = [];
let playing: Recorded | null = null;
/** Ends the loading of MPEG-DASH. */
let dash: AbortController | null = null;
/** Of the recording that plays, in seconds. */
let part: { from: number; to: number | null } = { from: 0, to: null };
/** A part that is being saved, or recordings that are being analyzed. */
let saving: { controller: AbortController; done: Promise<void> } | null = null;
/** Raised by each check and by closing: an older one shows nothing any more. */
let run = 0;
/** A line of its own: another recording can be played meanwhile. */
let saved: Shown = { text: () => '', tone: '' };
/** To choose as soon as it is in the list. */
let wantedCamera = '';
let analyzed = new Set<string>();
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

const cameraText = ({ address, channel }: Pick<Recorded, 'address' | 'channel'>): string => `${[nameOf(address), address].filter((part) => part !== '').join(' ')} · ${t('multi.channel', { channel })}`;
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
    [one.size === null ? 'MPEG-DASH' : `${(one.size / 1e6).toFixed(1)} MB`, isBusy(one, listedAt) ? t('recordings.busy') : '', one.kind === 'hidden' ? t('hide.mark') : one.kind === 'timelapse' ? t('lapse.mark') : ''].filter((part) => part !== '').join(' · ')]) row.insertCell().textContent = text;
  row.cells[0].title = `${one.folder}${one.folder.includes('\\') ? '\\' : '/'}${one.name}`;
  const isDone = analyzed.has(one.name);
  const analyze = button(t(isDone ? 'seen.analyzed' : 'seen.analyze'), () => startAnalysis([one]));
  analyze.title = t('seen.analyzeTitle');
  row.insertCell().append(button(t('player.play'), () => play(one)), ...(one.kind === '' ? [analyze] : []), ...(one.hasEvidence ? [button(t('recordings.check'), () => void check(one))] : []));
  return row;
}

const isSearch = (): boolean => byId<HTMLSelectElement>('recordings_show').value !== 'recordings';

/** "192.168.0.10/1", as the analysis names a camera. */
function seenCamera({ camera }: Pick<Seen, 'camera'>): Pick<Recorded, 'address' | 'channel'> {
  const at = camera.lastIndexOf('/');
  return { address: camera.slice(0, at), channel: camera.slice(at + 1) };
}

export const cameraName = (camera: string): string => cameraText(seenCamera({ camera }));

function seenRow(one: Seen): HTMLTableRowElement {
  const row = document.createElement('tr');
  const [from, to] = [new Date(one.from), new Date(one.to)];
  const end = from.toDateString() === to.toDateString() ? to.toLocaleTimeString(getLocale()) : to.toLocaleString(getLocale());
  const what = [t(`analysis.${one.className as ClassName}`) + (one.most > 1 ? ` × ${one.most}` : ''), ...one.rules].join(' · ');
  for (const text of [cameraText(seenCamera(one)), `${from.toLocaleString(getLocale())} – ${end}`, what]) row.insertCell().textContent = text;
  const found = recordingAt(list, one.camera, one.from);
  row.insertCell().append(found === null ? t('seen.notRecorded') : button(t('player.play'), () => {
    play(found.recording, Math.max(0, found.second - BEFORE_S));
    document.querySelectorAll('#recordings_seen_table tr.playing').forEach((other) => other.classList.remove('playing'));
    row.classList.add('playing');
  }));
  return row;
}

function renderSeen(): number {
  const text = (id: string): string => byId<HTMLInputElement>(id).value;
  const className = text('recordings_show');
  const found = searched(seen, { camera: text('recordings_camera'), className: className === 'any' ? '' : className, after: text('recordings_after'), before: text('recordings_before') });
  byId<HTMLTableElement>('recordings_seen_table').tBodies[0].replaceChildren(...found.slice(0, MAX_ROWS).map(seenRow));
  return found.length;
}

/** The chosen day, else the last ones. */
async function readSeen(): Promise<void> {
  if (isSearch() && dialog.isOpen()) {
    const day = byId<HTMLInputElement>('recordings_day').value;
    const start = new Date(`${day}T00:00`);
    const now = Date.now();
    const asked = day === '' ? [now - SEARCH_DAYS * DAY_MS, now] as const : [start.getTime(), new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1).getTime() - 1] as const;
    try {
      seen = await seenBetween(...asked);
    } catch (error) {
      tell({ text: () => String((error as Error)?.message ?? error), tone: 'bad' });
    }
  }
  render();
}

function renderShow(): void {
  const show = byId<HTMLSelectElement>('recordings_show');
  const before = show.value;
  show.replaceChildren(new Option(t('seen.recordings'), 'recordings'), new Option(t('seen.any'), 'any'), ...CLASS_NAMES.map((name) => new Option(t(`analysis.${name}`), name)));
  show.value = before || 'recordings';
}

function render(): void {
  const select = byId<HTMLSelectElement>('recordings_camera');
  const before = wantedCamera || select.value;
  const cameras = new Map([...list, ...(isSearch() ? seen.map(seenCamera) : [])].map((one) => [cameraOf(one), cameraText(one)]));
  select.replaceChildren(new Option(t('recordings.allCameras'), ''), ...[...cameras].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true })).map(([value, text]) => new Option(text, value)));
  select.value = cameras.has(before) ? before : '';
  if (cameras.has(wantedCamera)) wantedCamera = '';
  for (const id of ['recordings_seen_table', 'recordings_times', 'recordings_forget', 'recordings_seen_hint']) byId(id).hidden = !isSearch();
  byId('recordings_table').hidden = isSearch();
  byId('recordings_analyze').hidden = isSearch();
  byId<HTMLButtonElement>('recordings_analyze').disabled = saving !== null || toAnalyze().length === 0;
  byId('recordings_empty').hidden = isSearch() || list.length > 0 || listedAt === 0;
  if (isSearch()) {
    const count = renderSeen();
    byId('recordings_count').textContent = count > MAX_ROWS ? t('recordings.more', { shown: MAX_ROWS, count }) : t('seen.count', { count });
    return;
  }
  const shown = filtered();
  byId<HTMLTableElement>('recordings_table').tBodies[0].replaceChildren(...shown.slice(0, MAX_ROWS).map(rowOf));
  byId('recordings_count').textContent = shown.length > MAX_ROWS ? t('recordings.more', { shown: MAX_ROWS, count: shown.length }) : t('recordings.count', { count: shown.length });
}

/** Of those that are shown, without the ones that are done or still being recorded. */
const toAnalyze = (): Recorded[] => filtered().filter((one) => one.kind === '' && !analyzed.has(one.name) && !isBusy(one, listedAt));

/** A recording in a <video> that nobody sees. */
async function loadRecording(one: Recorded, signal: AbortSignal): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.muted = true;
  const loaded = new Promise<void>((resolve, reject) => {
    video.addEventListener('loadedmetadata', () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error(video.error?.message || 'video')), { once: true });
    if (one.isFolder) playDash(video, baseOf(one), signal, reject).catch(reject);
    else video.src = `${baseOf(one)}video`;
  });
  await loaded;
  if (!Number.isFinite(video.duration)) throw new Error('duration');
  return video;
}

async function analyze(chosenOnes: readonly Recorded[], signal: AbortSignal): Promise<void> {
  let count = 0;
  let done = 0;
  const failed: string[] = [];
  for (const [i, one] of chosenOnes.entries()) {
    if (signal.aborted) break;
    const progress = (part: number): void => show({ text: () => t('seen.analyzing', { n: i + 1, count: chosenOnes.length, file: one.name, percent: Math.floor(part * 100) }), tone: '' });
    progress(0);
    const end = new AbortController();
    let video: HTMLVideoElement | null = null;
    try {
      video = await loadRecording(one, end.signal);
      const camera = cameraOf(one);
      const from = startOf(one);
      const { seen: entries, counts, seconds } = await analyzeRecording(video, camera, from, currentSettings(), rulesOf(camera), signal, progress);
      await replaceSeen(camera, from, from + seconds * 1000, entries);
      putCounts(counts);
      count += entries.length;
      if (signal.aborted) break;
      done += 1;
      analyzed.add(one.name);
      try { localStorage.setItem(ANALYZED_KEY, JSON.stringify([...analyzed].slice(-MAX_ANALYZED))); } catch { /* storage blocked */ }
    } catch (error) {
      console.error('[analyze]', one.name, error);
      failed.push(`${one.name}: ${String((error as Error)?.message ?? error)}`);
    } finally {
      end.abort();
      video?.removeAttribute('src');
      video?.load();
    }
  }
  show({ text: () => [t('seen.analyzedAll', { done, count: chosenOnes.length, found: count }), ...failed.slice(0, 5)].join('\n'), tone: failed.length > 0 ? 'bad' : 'good' });
}

function startAnalysis(chosenOnes: readonly Recorded[]): void {
  if (saving !== null || chosenOnes.length === 0) return;
  const controller = new AbortController();
  pauseForView(true); // two at once would take a whole processor core
  const done = analyze(chosenOnes, controller.signal).finally(() => {
    pauseForView(false);
    saving = null;
    renderPart();
    void readSeen();
  });
  saving = { controller, done };
  renderPart();
  render();
}

function renderPart(): void {
  byId('recordings_part').hidden = playing === null;
  const { from, to } = part;
  byId('recordings_part_time').textContent = `${timeText(from)} – ${to === null ? '…' : timeText(to)}`;
  for (const id of ['recordings_from', 'recordings_to']) byId<HTMLButtonElement>(id).disabled = saving !== null;
  for (const id of ['recordings_save', 'recordings_hide']) byId<HTMLButtonElement>(id).disabled = saving !== null || to === null || to - from < MIN_PART_S;
  byId('recordings_save_stop').hidden = saving === null;
}

function stop(): void {
  dash?.abort();
  dash = null;
  playing = null;
  part = { from: 0, to: null };
  closeHidePanel();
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

function play(one: Recorded, second = 0): void {
  stop();
  run += 1; // the line is for the video now
  playing = one;
  renderPart();
  tell({ text: () => `${cameraText(one)} · ${one.day} ${one.time}`, tone: '' });
  const video = byId<HTMLVideoElement>('recordings_video');
  video.hidden = false;
  if (second > 0) {
    video.addEventListener('loadedmetadata', () => {
      if (playing !== one) return;
      if (second < video.duration) video.currentTime = second;
      else tell({ text: () => t('seen.notRecorded'), tone: 'bad' }); // it ended before, and something wrote to the file later
    }, { once: true });
  }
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

/** Runs until it is done or stopped; one at a time. */
function runJob(job: (signal: AbortSignal) => Promise<void>): void {
  const controller = new AbortController();
  const done = job(controller.signal).finally(() => {
    saving = null;
    renderPart();
  });
  saving = { controller, done };
  renderPart();
}

/** The clock of the file's name, `seconds` later. */
const clockAt = ({ day, time }: Recorded, seconds: number): Date => new Date(new Date(`${day}T${time}`).getTime() + Math.floor(seconds) * 1000);

/** Where a new file of `one` goes, what its evidence file says, and what became of it. */
async function saveAs(one: Recorded, from: number, to: number, ending: string, more: object, write: (storage: Storage, name: string, details: object | null) => Promise<Recorder>): Promise<void> {
  const host = http!;
  const settings = JSON.parse(localStorage.getItem('wisenet-recording') ?? '{}');
  const details = byId<HTMLInputElement>('recording_evidence').checked ? {
    address: one.address, channel: one.channel, cutFrom: one.name, rangeStart: clockAt(one, from).toISOString(), rangeEnd: clockAt(one, to).toISOString(),
    seconds: to - from, format: 'mp4', program: `Wisenet IP Installer ${chrome.runtime.getManifest().version}`, ...more,
  } : null;
  const folder = byId<HTMLInputElement>('recording_folder').value.trim() || String(settings.folder ?? '') || one.folder;
  const { failure, fileName, bytes, seconds, files, evidenceError } = await write(storageIn(host, folder, true), fileNameOf(one.address, one.channel, clockAt(one, from)) + ending, details);
  if (failure !== null) show({ text: () => reasonOf(failure), tone: 'bad' });
  else if (files === 0) show({ text: () => t('recording.failed', { reason: '0 s' }), tone: 'bad' });
  else show({ text: () => t('recordings.saved', { file: `${folder}${folder.includes('\\') ? '\\' : '/'}${fileName}`, time: timeText(seconds), size: (bytes / 1e6).toFixed(1) }) + evidenceText(evidenceError), tone: 'good' });
}

const percent = (key: 'recordings.saving' | 'hide.finding') => (done: number): void => show({ text: () => t(key, { percent: Math.floor(done * 100) }), tone: '' });

function failed(error: unknown): void {
  show({ text: () => (error instanceof CodecError ? t('hide.noCodec', { codec: error.message }) : t('recording.failed', { reason: String((error as Error)?.message ?? error) })), tone: 'bad' });
}

function startSaving(): void {
  const { from, to } = part;
  const one = playing;
  if (one === null || to === null || saving !== null) return;
  const progress = percent('recordings.saving');
  progress(0);
  runJob((signal) => saveAs(one, from, to, '', {}, async (storage, name, details) => savePart(await readerOf(one), from, to, storage, name, details, signal, progress)).catch(failed));
}

/** FR-14, first step: what the model finds is shown for a look through. */
function startHiding(): void {
  const { from, to } = part;
  const one = playing;
  if (one === null || to === null || saving !== null) return;
  closeHidePanel();
  byId<HTMLVideoElement>('recordings_video').pause();
  const progress = percent('hide.finding');
  progress(0);
  runJob(async (signal) => {
    pauseForView(true);
    try {
      const found = await findToHide(await readerOf(one), from, to, currentSettings(), signal, progress);
      show({ text: () => '', tone: '' });
      if (!signal.aborted && playing === one) showHidePanel(found, from, to);
    } catch (error) {
      failed(error);
    } finally {
      pauseForView(false);
    }
  });
}

/** Second step: the copy, with what the user chose. */
function startCopy(): void {
  const { from, to } = part;
  const [one, choice] = [playing, hideChoice()];
  if (one === null || to === null || choice === null || saving !== null) return;
  closeHidePanel();
  const progress = percent('recordings.saving');
  progress(0);
  runJob((signal) => saveAs(one, from, to, '_hidden', { changed: PEOPLE_HIDDEN, sound: choice.withSound }, async (storage, name, details) =>
    saveHidden(await readerOf(one), from, to, storage, name, details, { ...choice, mark: t('hide.mark') }, signal, progress)).catch(failed));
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

function open(): void {
  http = new NativeHttp();
  renderShow();
  render();
  dialog.open(byId('recordings_show'));
  void readSeen();
  void read();
}

/** From the video analysis: whatever it saw today, or in the hour that begins at `at`. */
export function openSeenSearch(wanted?: { camera: string; at: Date }): void {
  const now = wanted?.at ?? new Date();
  renderShow();
  byId<HTMLSelectElement>('recordings_show').value = 'any';
  byId<HTMLInputElement>('recordings_day').value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (wanted !== undefined) {
    wantedCamera = wanted.camera;
    const clock = (hour: number): string => `${String(hour % 24).padStart(2, '0')}:00`;
    byId<HTMLInputElement>('recordings_after').value = clock(now.getHours());
    byId<HTMLInputElement>('recordings_before').value = now.getHours() === 23 ? '' : clock(now.getHours() + 1);
  }
  open();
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
    seen = [];
    wantedCamera = '';
    listedAt = 0;
    show({ text: () => '', tone: '' });
  });
  try { analyzed = new Set((JSON.parse(localStorage.getItem(ANALYZED_KEY) ?? '[]') as unknown[]).filter((name) => typeof name === 'string')); } catch { /* storage blocked, or damaged */ }
  byId('recordings_open').addEventListener('click', () => {
    byId<HTMLSelectElement>('recordings_show').value = 'recordings';
    open();
  });
  byId('recordings_forget').addEventListener('click', () => {
    if (window.confirm(t('seen.forgetAsk'))) {
      analyzed.clear();
      try { localStorage.removeItem(ANALYZED_KEY); } catch { /* storage blocked */ }
      void Promise.all([forgetSeen(), forgetCounts()]).then(readSeen);
    }
  });
  byId('recordings_from').addEventListener('click', () => {
    const { currentTime } = byId<HTMLVideoElement>('recordings_video');
    closeHidePanel(); // it is for the part as it was
    part = { from: currentTime, to: part.to !== null && part.to > currentTime ? part.to : null };
    renderPart();
  });
  byId('recordings_to').addEventListener('click', () => {
    closeHidePanel();
    part.to = byId<HTMLVideoElement>('recordings_video').currentTime;
    renderPart();
  });
  byId('recordings_analyze').addEventListener('click', () => startAnalysis(toAnalyze()));
  byId('recordings_save').addEventListener('click', startSaving);
  byId('recordings_hide').addEventListener('click', startHiding);
  setupHidePanel(startCopy);
  byId('recordings_save_stop').addEventListener('click', () => saving?.controller.abort());
  byId('recordings_again').addEventListener('click', () => {
    if (saving !== null) return;
    stop();
    run += 1; // the files get other addresses: a check would miss them
    void readSeen();
    void read();
  });
  byId('recordings_camera').addEventListener('change', () => { wantedCamera = ''; render(); });
  for (const id of ['recordings_after', 'recordings_before']) byId(id).addEventListener('change', render);
  for (const id of ['recordings_show', 'recordings_day']) byId(id).addEventListener('change', () => void readSeen());
  const video = byId<HTMLVideoElement>('recordings_video');
  video.addEventListener('error', () => { if (playing !== null && video.hasAttribute('src')) cantPlay(playing, video.error?.message); });
  video.addEventListener('ended', () => {
    if (part.from > 0 || part.to !== null || saving !== null) return; // somebody chooses a part
    const next = playing === null ? undefined : nextOf(list, playing);
    if (next !== undefined) play(next);
  });
  onLocaleChanged(() => {
    if (!dialog.isOpen()) return;
    renderShow();
    render();
    tell(message);
    show(saved);
  });
}
