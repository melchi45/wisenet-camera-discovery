// Recording (ROADMAP F41, docs/recording/), extension only: the controls in the
// Tools tab. The selected player's samples go to files through the native host.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { NativeHttp } from '../nativeHttp';
import { OldHostError } from '../networkTest';
import { state } from '../state';
import type { FileEnd } from './mp4Writer';
import { fileNameOf, FORMATS, Recorder, type Format, type RecorderError, type Storage } from './recorder';
import type { MediaData } from './samples';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: { STOPPED: number };
declare var RTSPOverWebSocketPlayType: { LIVE: unknown };

const SETTINGS_KEY = 'wisenet-recording';
/** The native host takes one message at a time; a larger one holds it up. */
const MAX_WRITE = 512 * 1024;
const TICK_MS = 500;
/** Without a picture for this long the file is finished; the next one begins another. */
const SILENT_MS = 5000;
/** A video that plays and gives no samples: the player draws it on a <canvas>. */
const UNSUPPORTED_MS = 10000;

interface Settings { format: Format; folder: string; minutes: number; audio: boolean }
interface Session { player: any; recorder: Recorder; http: NativeHttp; timer: number; heard: number; since: number; isTaking: boolean }

let session: Session | null = null;
let settings: Settings = { format: 'mp4', folder: '', minutes: 10, audio: false };
/** Shown while nothing is recorded; a function, for another language. */
let outcome: () => string = () => '';

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;
const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(1);

function base64(data: Uint8Array): string {
  let text = '';
  for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000));
  return btoa(text);
}

function storageIn(http: NativeHttp, folder: string): Storage {
  let id = '';
  const write = async (data: Uint8Array): Promise<number> => {
    let free = Infinity;
    for (let at = 0; at < data.length; at += MAX_WRITE) free = await http.writeRecording(id, base64(data.subarray(at, at + MAX_WRITE)));
    return free;
  };
  return {
    open: async (name) => {
      const file = await http.openRecording(folder, `${name}.mp4`);
      id = file.id;
      return file.name;
    },
    write,
    close: async (end: FileEnd | null) => {
      if (end !== null) await write(end.append);
      await http.closeRecording(id, end === null ? '' : base64(end.patch), end?.offset ?? 0);
    },
  };
}

/** MPEG-DASH: a new folder, and whole files in it. */
function folderStorageIn(http: NativeHttp, folder: string): Storage {
  let id = '';
  return {
    open: async (name) => {
      const made = await http.openRecordingFolder(folder, name);
      id = made.id;
      return `${made.name}/manifest.mpd`;
    },
    write: async (data, file) => {
      let free = Infinity;
      for (let at = 0; at < data.length; at += MAX_WRITE) {
        free = await http.writeRecordingFile(id, file!, base64(data.subarray(at, at + MAX_WRITE)), at + MAX_WRITE < data.length);
      }
      return free;
    },
    close: () => http.closeRecordingFolder(id),
  };
}

function timeText(seconds: number): string {
  const whole = Math.floor(seconds);
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map((part) => String(part).padStart(2, '0')).join(':');
}

function render(): void {
  const isRecording = session !== null;
  byId<HTMLButtonElement>('recording_start').disabled = isRecording;
  byId<HTMLButtonElement>('recording_stop').disabled = !isRecording;
  for (const id of ['recording_format', 'recording_folder', 'recording_minutes', 'recording_audio']) byId(id).disabled = isRecording;
  byId('recording_dash_hint').hidden = byId('recording_format').value !== 'dash';
  const line = byId('recording_state');
  let text = outcome();
  if (session !== null) {
    const { recorder, player, heard, since } = session;
    const now = performance.now();
    if (now - heard < SILENT_MS) text = t('recording.running', { time: timeText(recorder.seconds), size: megabytes(recorder.bytes), file: recorder.fileName });
    else if (!isLive(player)) text = t('recording.liveOnly');
    else if (player.readyState !== RTSPOverWebSocketPlayState.STOPPED && now - Math.max(heard, since) > UNSUPPORTED_MS) text = t('recording.unsupported');
    else text = t('recording.waiting');
    line.classList.toggle('is-recording', now - heard < SILENT_MS);
  } else line.classList.remove('is-recording');
  if (line.textContent !== text) line.textContent = text;
}

const isLive = (player: any): boolean => (player.playType ?? null) === null || player.playType === RTSPOverWebSocketPlayType.LIVE;

function reasonOf(error: RecorderError, reason: string): string {
  if (error === 'failed') return /^unknown command/.test(reason) ? t('network.oldHost') : t('recording.failed', { reason });
  return t(`recording.${error}`);
}

function start(): void {
  if (session !== null) return;
  const player = state.getSelectedPlayer() as any;
  const isDash = byId('recording_format').value === 'dash';
  settings = { format: isDash ? 'dash' : 'mp4', folder: byId('recording_folder').value.trim(), minutes: Math.min(120, Math.max(1, Math.round(Number(byId('recording_minutes').value)) || 10)), audio: byId('recording_audio').checked };
  byId('recording_minutes').value = String(settings.minutes);
  // The host says the same; here the message is clearer.
  if (!/^([A-Za-z]:[\\/]|[\\/])/.test(settings.folder)) {
    outcome = () => t('recording.folderMissing');
    render();
    byId('recording_folder').focus();
    return;
  }
  if (!player || !('mediaCallback' in player)) {
    outcome = () => t('recording.unsupported');
    render();
    return;
  }
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* storage blocked */ }
  const http = new NativeHttp(); // its own process, for as long as the recording
  const recorder = new Recorder((isDash ? folderStorageIn : storageIn)(http, settings.folder), {
    format: settings.format, withAudio: settings.audio, minutesPerFile: settings.minutes, nameOf: () => fileNameOf(String(player.hostname ?? ''), String(player.channel ?? '1'), new Date()),
  }, () => void end());
  const current: Session = {
    player, recorder, http, heard: -Infinity, since: performance.now(), isTaking: false,
    timer: window.setInterval(() => {
      if (current.isTaking && performance.now() - current.heard >= SILENT_MS) {
        current.isTaking = false;
        recorder.pause();
      }
      render();
    }, TICK_MS),
  };
  session = current;
  player.mediaCallback = (media: MediaData): void => {
    if (media.type !== 'init') {
      if (!isLive(player)) return;
      if (media.type === 'video') {
        current.heard = performance.now();
        current.isTaking = true;
      }
    }
    recorder.take(media);
  };
  render();
}

async function end(): Promise<void> {
  if (session === null) return;
  const { player, recorder, http, timer } = session;
  session = null;
  player.mediaCallback = null;
  window.clearInterval(timer);
  byId<HTMLButtonElement>('recording_start').disabled = true;
  await recorder.stop(); // what waits is still written
  http.close();
  const { files, bytes, failure } = recorder;
  const saved = (): string => t('recording.saved', { count: files, size: megabytes(bytes) });
  outcome = failure === null ? saved : () => `${reasonOf(failure.error, failure.reason)} · ${saved()}`;
  render();
}

export function setupRecording(): void {
  if (!IS_EXTENSION) return;
  byId('recording_control').hidden = false;
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (typeof stored?.folder === 'string') settings.folder = stored.folder;
    if (Number.isInteger(stored?.minutes)) settings.minutes = stored.minutes;
    settings.audio = stored?.audio === true;
    if (FORMATS.includes(stored?.format)) settings.format = stored.format;
  } catch { /* storage blocked, or damaged */ }
  byId('recording_format').value = settings.format;
  byId('recording_format').addEventListener('change', render);
  byId('recording_folder').value = settings.folder;
  byId('recording_minutes').value = String(settings.minutes);
  byId('recording_audio').checked = settings.audio;
  byId('recording_start').addEventListener('click', start);
  byId('recording_stop').addEventListener('click', () => void end());
  // The folder that the host offers, once someone looks.
  byId('control_tab_tools_button').addEventListener('click', () => {
    if (byId('recording_folder').value !== '') return;
    const http = new NativeHttp();
    http.recordingFolder().then((folder) => { if (byId('recording_folder').value === '') byId('recording_folder').value = folder; }, (error) => {
      if (error instanceof OldHostError) {
        outcome = () => t('network.oldHost');
        render();
      }
    }).finally(() => http.close());
  });
  onLocaleChanged(render);
  render();
}
