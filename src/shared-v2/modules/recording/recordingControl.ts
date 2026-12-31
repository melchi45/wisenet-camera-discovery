// Recording (ROADMAP F41, docs/recording/), extension only: the controls in the
// Tools tab. The selected player's samples go to files through the native host.

import { getLocale, onLocaleChanged, t } from '../../../component/i18n/i18n';
import type { MessageKey } from '../../../component/i18n/i18n';
import { NativeHttp } from '../nativeHttp';
import { OldHostError } from '../networkTest';
import { subscribePlayerEvent } from '../playerEventHub';
import { state } from '../state';
import { CameraRecording, canRecord, isLive, type CameraDetails, type RecordingSettings } from './cameraRecording';
import { setupEvidenceCheck } from './evidenceControl';
import { FORMATS, type RecorderError } from './recorder';
import { isTime, nextStart, type Schedule } from './schedule';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: { STOPPED: number };

const SETTINGS_KEY = 'wisenet-recording';
/** A video that plays and gives no samples: the player draws it on a <canvas>. */
const UNSUPPORTED_MS = 10000;
const CLEAN_UP_MS = 60 * 60 * 1000;

interface Session { player: any; recording: CameraRecording; http: NativeHttp; since: number; endCleanUp: () => void }

let session: Session | null = null;
let settings: RecordingSettings = { format: 'mp4', folder: '', minutes: 10, audio: false, evidence: false, schedule: null, eventSeconds: 0, keepDays: 0, keepGigabytes: 0 };
/** Shown while nothing is recorded; a function, for another language. */
let outcome: () => string = () => '';
/** What was deleted. */
let cleaned: () => string = () => '';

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
  byId('recording_settings').toggleAttribute('disabled', isRecording);
  byId('recording_events').hidden = !byId('recording_on_event').checked;
  byId('recording_times').hidden = !byId('recording_scheduled').checked;
  byId('recording_dash_hint').hidden = byId('recording_format').value !== 'dash';
  const line = byId('recording_state');
  let text = outcome();
  if (session !== null) {
    const { recording: { recorder, heard, isReceiving, isRecording: isWriting }, player, since } = session;
    if (isWriting) text = t('recording.running', { time: timeText(recorder.seconds), size: megabytes(recorder.bytes), file: recorder.fileName });
    else if (!session.recording.isDue) text = nextText();
    else if (!isLive(player)) text = t('recording.liveOnly');
    else if (isReceiving) text = t(session.recording.isWaitingForEvent ? 'recording.eventWait' : 'recording.keyFrame');
    else if (player.readyState !== RTSPOverWebSocketPlayState.STOPPED && performance.now() - Math.max(heard, since) > UNSUPPORTED_MS) text = t('recording.unsupported');
    else text = t('recording.waiting');
    line.classList.toggle('is-recording', isWriting);
  } else line.classList.remove('is-recording');
  if (line.textContent !== text) line.textContent = text;
}

const dayInputs = (): HTMLInputElement[] => Array.from(document.querySelectorAll<HTMLInputElement>('#recording_days input'));

/** While it waits for the next of the set times. */
export function nextText(): string {
  const next = settings.schedule === null ? null : nextStart(settings.schedule, new Date());
  return t('recording.next', { time: next === null ? '-' : next.toLocaleString(getLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' }) });
}

/** Monday first; the names come from the browser. */
function renderDays(): void {
  const before = dayInputs();
  const chosen = before.length > 0 ? before.filter(({ checked }) => checked).map(({ value }) => Number(value)) : settings.schedule?.days ?? [0, 1, 2, 3, 4, 5, 6];
  byId('recording_days').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((day) => {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = String(day);
    input.checked = chosen.includes(day);
    const label = document.createElement('label');
    label.append(input, ` ${new Date(2026, 0, 4 + day).toLocaleDateString(getLocale(), { weekday: 'short' })}`); // 4 January 2026 is a Sunday
    return label;
  }));
}

/** Deletes old recordings now and once an hour, when the settings say so. Returns what ends it. */
export function startCleanUp(http: NativeHttp, { folder, keepDays, keepGigabytes }: RecordingSettings): () => void {
  if (keepDays === 0 && keepGigabytes === 0) return () => {};
  let deleted = 0;
  let bytes = 0;
  let isRunning = false;
  const clean = (): void => {
    if (isRunning) return;
    isRunning = true;
    http.cleanUpRecordings(folder, keepDays, keepGigabytes).then((result) => {
      deleted += result.deleted;
      bytes += result.bytes;
      cleaned = () => (deleted === 0 ? '' : t('recording.deleted', { count: deleted, size: megabytes(bytes) }));
    }, (error) => {
      const reason = String((error as Error)?.message ?? error);
      cleaned = () => reasonOf({ error: 'failed', reason });
    }).finally(() => {
      isRunning = false;
      byId('recording_cleaned').textContent = cleaned();
    });
  };
  clean();
  const timer = window.setInterval(clean, CLEAN_UP_MS);
  return () => window.clearInterval(timer);
}

export function reasonOf({ error, reason }: { error: RecorderError; reason: string }): string {
  if (error === 'failed') return /^unknown command/.test(reason) ? t('network.oldHost') : t('recording.failed', { reason });
  return t(`recording.${error}`);
}

/** Null when the box is not ticked. */
function readSchedule(): Schedule | null {
  for (const id of ['recording_from', 'recording_to']) if (!isTime(byId(id).value)) byId(id).value = '00:00';
  if (!byId('recording_scheduled').checked) return null;
  return { from: byId('recording_from').value, to: byId('recording_to').value, days: dayInputs().filter(({ checked }) => checked).map(({ value }) => Number(value)) };
}

function readEventSeconds(): number {
  const seconds = Math.min(600, Math.max(5, Math.round(Number(byId('recording_event_seconds').value)) || 30));
  byId('recording_event_seconds').value = String(seconds);
  return byId('recording_on_event').checked ? seconds : 0;
}

/** A rule of the video analysis was met, for the selected player. */
export function noteRuleEvent(player: unknown): void {
  if (session?.player === player) session?.recording.noteEvent();
}

/** Empty or not a number: no limit. */
function readLimit(id: string): number {
  const value = Math.floor(Number(byId(id).value));
  const limit = value >= 1 ? value : 0;
  byId(id).value = limit === 0 ? '' : String(limit);
  return limit;
}

/** The settings of the Tools tab, kept for the next time; a text when something is missing in them. */
export function readRecordingSettings(): RecordingSettings | MessageKey {
  settings = {
    format: byId('recording_format').value === 'dash' ? 'dash' : 'mp4', folder: byId('recording_folder').value.trim(),
    minutes: Math.min(120, Math.max(1, Math.round(Number(byId('recording_minutes').value)) || 10)), audio: byId('recording_audio').checked, evidence: byId('recording_evidence').checked,
    schedule: readSchedule(), eventSeconds: readEventSeconds(), keepDays: readLimit('recording_keep_days'), keepGigabytes: readLimit('recording_keep_gigabytes'),
  };
  byId('recording_minutes').value = String(settings.minutes);
  // The host says the same; here the message is clearer.
  if (!/^([A-Za-z]:[\\/]|[\\/])/.test(settings.folder)) return 'recording.folderMissing';
  if (settings.schedule?.days.length === 0) return 'recording.noDay';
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

/** Only while the page is connected to the camera that this player shows. */
function selectedDetails(player: any): CameraDetails {
  const info = state.deviceInformation.deviceInfo;
  if (!info || state.getSelectedPlayer() !== player) return {};
  const text = (value: unknown): string => String(value ?? '');
  return { name: text(info.DeviceName), model: text(info.Model), serialNumber: text(info.SerialNumber), macAddress: text(info.ConnectedMACAddress), firmware: text(info.FirmwareVersion) };
}

/** For the line after a recording. */
export const evidenceText = (reason: string | null): string => (reason === null ? '' : ` · ${t('evidence.failed', { reason })}`);

function start(): void {
  if (session !== null) return;
  const player = state.getSelectedPlayer() as any;
  const chosen = readRecordingSettings();
  if (typeof chosen === 'string') {
    outcome = () => t(chosen);
    render();
    if (chosen === 'recording.folderMissing') byId('recording_folder').focus();
    return;
  }
  if (!canRecord(player)) {
    outcome = () => t('recording.unsupported');
    render();
    return;
  }
  const http = new NativeHttp(); // its own process, for as long as the recording
  session = { player, http, since: performance.now(), endCleanUp: startCleanUp(http, chosen), recording: new CameraRecording(http, chosen, () => selectedDetails(player), render, () => void end()) };
  session.recording.attach(player);
  render();
}

async function end(): Promise<void> {
  if (session === null) return;
  const { recording, http, endCleanUp } = session;
  session = null;
  endCleanUp();
  byId<HTMLButtonElement>('recording_start').disabled = true;
  await recording.stop();
  http.close();
  const { files, bytes, failure, evidenceError } = recording.recorder;
  const saved = (): string => t('recording.saved', { count: files, size: megabytes(bytes) }) + evidenceText(evidenceError);
  outcome = failure === null ? saved : () => `${reasonOf(failure)} · ${saved()}`;
  render();
}

export function setupRecording(): void {
  if (!IS_EXTENSION) return;
  setupEvidenceCheck();
  byId('recording_control').hidden = false;
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (typeof stored?.folder === 'string') settings.folder = stored.folder;
    if (Number.isInteger(stored?.minutes)) settings.minutes = stored.minutes;
    settings.audio = stored?.audio === true;
    settings.evidence = stored?.evidence === true;
    if (FORMATS.includes(stored?.format)) settings.format = stored.format;
    for (const key of ['keepDays', 'keepGigabytes'] as const) if (Number.isInteger(stored?.[key]) && stored[key] > 0) settings[key] = stored[key];
    if (Number.isInteger(stored?.eventSeconds) && stored.eventSeconds >= 5) settings.eventSeconds = stored.eventSeconds;
    const { from, to, days } = stored?.schedule ?? {};
    if (isTime(from) && isTime(to) && Array.isArray(days)) settings.schedule = { from, to, days: days.filter((day) => [0, 1, 2, 3, 4, 5, 6].includes(day)) };
  } catch { /* storage blocked, or damaged */ }
  byId('recording_format').value = settings.format;
  byId('recording_format').addEventListener('change', render);
  byId('recording_folder').value = settings.folder;
  byId('recording_minutes').value = String(settings.minutes);
  byId('recording_audio').checked = settings.audio;
  byId('recording_evidence').checked = settings.evidence;
  byId('recording_keep_days').value = settings.keepDays === 0 ? '' : String(settings.keepDays);
  byId('recording_keep_gigabytes').value = settings.keepGigabytes === 0 ? '' : String(settings.keepGigabytes);
  byId('recording_scheduled').checked = settings.schedule !== null;
  byId('recording_from').value = settings.schedule?.from ?? '18:00';
  byId('recording_to').value = settings.schedule?.to ?? '08:00';
  byId('recording_scheduled').addEventListener('change', render);
  byId('recording_on_event').checked = settings.eventSeconds > 0;
  byId('recording_event_seconds').value = String(settings.eventSeconds || 30);
  byId('recording_on_event').addEventListener('change', render);
  subscribePlayerEvent('timestamp', (event) => { if (session?.player === event.target) session?.recording.noteTime(event.detail?.timestamp); });
  subscribePlayerEvent('meta', (event) => { if (session?.player === event.target) session?.recording.noteMetadata(event.detail?.xml); });
  renderDays();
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
  onLocaleChanged(() => {
    renderDays();
    byId('recording_cleaned').textContent = cleaned();
    render();
  });
  render();
}
