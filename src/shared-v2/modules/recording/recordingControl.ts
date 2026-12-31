// Recording (ROADMAP F41, docs/recording/), extension only: the controls in the
// Tools tab. The selected player's samples go to files through the native host.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { NativeHttp } from '../nativeHttp';
import { OldHostError } from '../networkTest';
import { state } from '../state';
import { CameraRecording, canRecord, isLive, type RecordingSettings } from './cameraRecording';
import { FORMATS, type RecorderError } from './recorder';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: { STOPPED: number };

const SETTINGS_KEY = 'wisenet-recording';
/** A video that plays and gives no samples: the player draws it on a <canvas>. */
const UNSUPPORTED_MS = 10000;

interface Session { player: any; recording: CameraRecording; http: NativeHttp; since: number }

let session: Session | null = null;
let settings: RecordingSettings = { format: 'mp4', folder: '', minutes: 10, audio: false };
/** Shown while nothing is recorded; a function, for another language. */
let outcome: () => string = () => '';

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;
export const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(1);

export function timeText(seconds: number): string {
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
    const { recording: { recorder, heard, isReceiving, isRecording: isWriting }, player, since } = session;
    if (isWriting) text = t('recording.running', { time: timeText(recorder.seconds), size: megabytes(recorder.bytes), file: recorder.fileName });
    else if (!isLive(player)) text = t('recording.liveOnly');
    else if (isReceiving) text = t('recording.keyFrame');
    else if (player.readyState !== RTSPOverWebSocketPlayState.STOPPED && performance.now() - Math.max(heard, since) > UNSUPPORTED_MS) text = t('recording.unsupported');
    else text = t('recording.waiting');
    line.classList.toggle('is-recording', isWriting);
  } else line.classList.remove('is-recording');
  if (line.textContent !== text) line.textContent = text;
}

export function reasonOf({ error, reason }: { error: RecorderError; reason: string }): string {
  if (error === 'failed') return /^unknown command/.test(reason) ? t('network.oldHost') : t('recording.failed', { reason });
  return t(`recording.${error}`);
}

/** The settings of the Tools tab, kept for the next time; null when the folder is not a full path. */
export function readRecordingSettings(): RecordingSettings | null {
  settings = {
    format: byId('recording_format').value === 'dash' ? 'dash' : 'mp4', folder: byId('recording_folder').value.trim(),
    minutes: Math.min(120, Math.max(1, Math.round(Number(byId('recording_minutes').value)) || 10)), audio: byId('recording_audio').checked,
  };
  byId('recording_minutes').value = String(settings.minutes);
  // The host says the same; here the message is clearer.
  if (!/^([A-Za-z]:[\\/]|[\\/])/.test(settings.folder)) return null;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* storage blocked */ }
  return settings;
}

/** Fills in the folder that the host offers, when there is none. */
export async function offerRecordingFolder(): Promise<void> {
  if (byId('recording_folder').value !== '') return;
  const http = new NativeHttp();
  try {
    const folder = await http.recordingFolder();
    if (byId('recording_folder').value === '') byId('recording_folder').value = folder;
  } finally {
    http.close();
  }
}

function start(): void {
  if (session !== null) return;
  const player = state.getSelectedPlayer() as any;
  const chosen = readRecordingSettings();
  if (chosen === null) {
    outcome = () => t('recording.folderMissing');
    render();
    byId('recording_folder').focus();
    return;
  }
  if (!canRecord(player)) {
    outcome = () => t('recording.unsupported');
    render();
    return;
  }
  const http = new NativeHttp(); // its own process, for as long as the recording
  session = { player, http, since: performance.now(), recording: new CameraRecording(http, chosen, render, () => void end()) };
  session.recording.attach(player);
  render();
}

async function end(): Promise<void> {
  if (session === null) return;
  const { recording, http } = session;
  session = null;
  byId<HTMLButtonElement>('recording_start').disabled = true;
  await recording.stop();
  http.close();
  const { files, bytes, failure } = recording.recorder;
  const saved = (): string => t('recording.saved', { count: files, size: megabytes(bytes) });
  outcome = failure === null ? saved : () => `${reasonOf(failure)} · ${saved()}`;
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
    offerRecordingFolder().catch((error) => {
      if (!(error instanceof OldHostError)) return;
      outcome = () => t('network.oldHost');
      render();
    });
  });
  onLocaleChanged(render);
  render();
}
