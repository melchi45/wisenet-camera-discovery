// Recording (docs/recording/ FR-6), extension only: every camera of the
// multi-camera view. multiViewDialog.ts owns the tiles; this one their recordings.

import { onLocaleChanged, t, translateElement } from '../../../component/i18n/i18n';
import { NativeHttp } from '../nativeHttp';
import { CameraRecording, canRecord } from './cameraRecording';
import { megabytes, evidenceText, nextText, offerRecordingFolder, readRecordingSettings, reasonOf, startCleanUp, timeText } from './recordingControl';

declare var IS_EXTENSION: boolean;

const LARGE_KEY = 'wisenet-multi-view-record-large';

/** A camera of the view. Its player changes when the stream starts again. */
export interface RecordedTile {
  readonly element: HTMLElement;
  readonly name: string;
  readonly macAddress: string;
  readonly player: any;
  /** Starts the stream when it has failed. */
  retry(): void;
}

interface View {
  tiles(): RecordedTile[];
  /** Starts every stream again: another picture size. */
  restart(): void;
  /** Whether the page, the choice of cameras and the layout can be changed. */
  lock(locked: boolean): void;
}

interface Session { http: NativeHttp; folder: string; since: number; recordings: Map<RecordedTile, CameraRecording>; isLarge: boolean; endCleanUp: () => void }

let view: View;
let session: Session | null = null;
/** Between the click and the first stream, and while the ends are written. */
let isBusy = false;
let outcome: () => string = () => '';

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;

export const isRecordingView = (): boolean => session !== null;
export const wantsLargePicture = (): boolean => session !== null && session.isLarge;

function render(): void {
  const button = byId<HTMLButtonElement>('multi_view_record');
  button.disabled = isBusy;
  button.setAttribute('aria-pressed', String(session !== null));
  translateElement(button, session === null ? 'recording.start' : 'player.stop');
  byId('multi_view_record_large').disabled = isBusy || session !== null;
  let text = outcome();
  if (session !== null) {
    const { recordings, folder, since } = session;
    let receiving = 0;
    let bytes = 0;
    let trouble = '';
    const all = [...recordings.values()];
    const waitText = all.every(({ isDue }) => !isDue) ? nextText() : all.every(({ isWaitingForEvent }) => isWaitingForEvent) ? t('recording.eventWait') : null;
    recordings.forEach(({ recorder, isRecording }, { element, name }) => {
      element.classList.toggle('is-recording', isRecording);
      if (isRecording) receiving++;
      bytes += recorder.bytes;
      if (recorder.failure !== null) trouble ||= ` · ${name}: ${reasonOf(recorder.failure)}`;
    });
    text = waitText !== null ? waitText + trouble : t('multi.recording', { count: receiving, total: recordings.size, time: timeText((performance.now() - since) / 1000), size: megabytes(bytes), folder }) + trouble;
  }
  const line = byId('multi_view_record_state');
  if (line.textContent !== text) line.textContent = text;
}

/** A new player of a tile, before it plays. */
export function recordTile(tile: RecordedTile): void {
  if (canRecord(tile.player)) session?.recordings.get(tile)?.attach(tile.player);
}

/** The player of a tile is about to go away. */
export function releaseTile(tile: RecordedTile): void {
  session?.recordings.get(tile)?.detach();
}

export const noteTileTime = (tile: RecordedTile, timestamp: unknown): void => session?.recordings.get(tile)?.noteTime(timestamp);

/** A rule of the video analysis was met. */
export const noteTileRule = (tile: RecordedTile): void => session?.recordings.get(tile)?.noteEvent();

/** Metadata of a tile's camera, with its events. */
export function noteTileMetadata(tile: RecordedTile, xml: unknown): void {
  session?.recordings.get(tile)?.noteMetadata(xml);
}

async function start(): Promise<void> {
  isBusy = true;
  outcome = () => '';
  render();
  await offerRecordingFolder().catch(() => {}); // without the host the first file fails, with the reason
  isBusy = false;
  const tiles = view.tiles();
  if (tiles.length === 0 || session !== null) { // closed meanwhile
    render();
    return;
  }
  const settings = readRecordingSettings();
  if (typeof settings === 'string') {
    outcome = () => t(settings);
    render();
    return;
  }
  const http = new NativeHttp(); // one process for all of them, for as long as the recording
  const recordings = new Map<RecordedTile, CameraRecording>();
  session = { http, folder: settings.folder, since: performance.now(), recordings, isLarge: byId('multi_view_record_large').checked, endCleanUp: startCleanUp(http, settings) };
  tiles.forEach((tile) => recordings.set(tile, new CameraRecording(http, settings, () => ({ name: tile.name, macAddress: tile.macAddress }), render, () => {
    // The others go on, unless it was the last one.
    if ([...recordings.values()].every(({ recorder }) => recorder.failure !== null)) void stopRecordingView();
    else render();
  })));
  view.lock(true);
  if (session.isLarge) view.restart();
  else {
    tiles.forEach((tile) => {
      recordTile(tile);
      tile.retry();
    });
  }
  render();
}

/** `isClosing`: the tiles go away, so their streams do not start again. */
export async function stopRecordingView(isClosing = false): Promise<void> {
  if (session === null) return;
  const { http, recordings, isLarge, endCleanUp } = session;
  session = null;
  endCleanUp();
  isBusy = true;
  recordings.forEach((_, { element }) => element.classList.remove('is-recording'));
  const written = Promise.all([...recordings.values()].map((recording) => recording.stop()));
  if (!isClosing) {
    view.lock(false);
    if (isLarge) view.restart();
  }
  render();
  await written;
  http.close();
  isBusy = false;
  const all = [...recordings].map(([{ name }, { recorder }]) => ({ name, recorder }));
  const files = all.reduce((sum, { recorder }) => sum + recorder.files, 0);
  const bytes = all.reduce((sum, { recorder }) => sum + recorder.bytes, 0);
  const failed = all.find(({ recorder }) => recorder.failure !== null);
  outcome = () => t('recording.saved', { count: files, size: megabytes(bytes) }) + (failed === undefined ? '' : ` · ${failed.name}: ${reasonOf(failed.recorder.failure!)}`)
    + evidenceText(all.find(({ recorder }) => recorder.evidenceError !== null)?.recorder.evidenceError ?? null);
  render();
}

export function setupMultiViewRecording(owner: View): void {
  view = owner;
  if (!IS_EXTENSION) return;
  byId('multi_view_recording').hidden = false;
  const large = byId('multi_view_record_large');
  try { large.checked = localStorage.getItem(LARGE_KEY) === 'on'; } catch { /* storage blocked */ }
  large.addEventListener('change', () => {
    try { localStorage.setItem(LARGE_KEY, large.checked ? 'on' : 'off'); } catch { /* storage blocked */ }
  });
  byId('multi_view_record').addEventListener('click', () => void (session === null ? start() : stopRecordingView()));
  onLocaleChanged(render);
}
