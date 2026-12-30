// Video analysis (ROADMAP F40, docs/video-analysis/), extension only: the switch
// in the Tools tab. Takes pictures from the selected player, one at a time.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { state } from '../state';
import { drawBoxes, removeBoxes } from './analysisOverlay';
import type { AnalysisAnswer, AnalysisRequest } from './analysisWorker';
import { CLASS_NAMES, countByClass, type ClassName, type Detection } from './detections';
import { parseSettings, SETTINGS_KEY, waitAfter, type AnalysisSettings } from './analysisSettings';

declare var IS_EXTENSION: boolean;
declare var RTSPOverWebSocketPlayState: { STOPPED: number };

type Source = HTMLVideoElement | HTMLCanvasElement;

/** While there is nothing to analyze. */
const IDLE_MS = 500;

let settings: AnalysisSettings;
let worker: Worker | null = null;
let timer = 0;
let isReady = false;
let failure = '';
/** What the last answer was about; null after a stop. */
let last: { source: Source; width: number; height: number; detections: Detection[] } | null = null;
let analyzedTime: number | null = null;
let answerTimes: number[] = [];

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;

const isFisheye = (): boolean => Boolean((state.getSelectedPlayer() as any)?.fisheye);

/** The picture of the selected player, or null while it shows none. */
function currentSource(): Source | null {
  const player = state.getSelectedPlayer() as any;
  if (!player || player.readyState === RTSPOverWebSocketPlayState.STOPPED) return null;
  const video = player.querySelector('video') as HTMLVideoElement | null;
  if (video !== null) return video.readyState >= 2 && video.videoWidth > 0 ? video : null;
  const canvas = player.querySelector('canvas:not(.fisheye-dewarp-view)') as HTMLCanvasElement | null;
  return canvas !== null && canvas.width > 0 && canvas.height > 0 ? canvas : null;
}

function foundText(detections: readonly Detection[]): string {
  const counts = countByClass(detections);
  return counts.length === 0 ? t('analysis.nothing') : counts.map(([name, count]) => `${t(`analysis.${name}`)} ${count}`).join(', ');
}

function renderState(): void {
  let text = '';
  if (worker !== null || failure !== '') {
    if (failure !== '') text = t('analysis.failed', { reason: failure });
    else if (!isReady) text = t('analysis.loading');
    else if (isFisheye()) text = t('analysis.fisheye');
    else if (last === null) text = t('analysis.waiting');
    else {
      const seconds = (answerTimes[answerTimes.length - 1] - answerTimes[0]) / 1000;
      const rate = seconds > 0 ? ((answerTimes.length - 1) / seconds).toFixed(1) : '–';
      text = t('analysis.running', { rate, found: foundText(last.detections) });
    }
  }
  const line = byId('analysis_state');
  if (line.textContent !== text) line.textContent = text;
}

function renderBoxes(): void {
  if (last === null || !settings.boxes) removeBoxes();
  else drawBoxes(last.source, last.width, last.height, last.detections);
}

function forgetPicture(): void {
  last = null;
  analyzedTime = null;
  answerTimes = [];
  renderBoxes();
}

const next = (ms: number): void => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void takePicture(), ms);
};

async function takePicture(): Promise<void> {
  const asked = worker;
  if (asked === null) return;
  const source = isFisheye() ? null : currentSource();
  if (last !== null && last.source !== source) forgetPicture(); // stopped, or another camera
  if (source === null || document.hidden) {
    renderState();
    next(IDLE_MS);
    return;
  }
  const time = source instanceof HTMLVideoElement ? source.currentTime : null;
  if (time !== null && time === analyzedTime) { // paused
    next(IDLE_MS);
    return;
  }
  try {
    const picture = await createImageBitmap(source);
    if (worker !== asked) {
      picture.close();
      return;
    }
    analyzedTime = time;
    pending = { source, width: picture.width, height: picture.height };
    const request: AnalysisRequest = { picture, classes: settings.classes, minConfidence: settings.minConfidence };
    asked.postMessage(request, [picture]);
  } catch {
    next(IDLE_MS); // the source went away or has no picture yet
  }
}

let pending: { source: Source; width: number; height: number } | null = null;

function onAnswer(message: AnalysisAnswer): void {
  if (message.type === 'error') {
    stop(message.message);
    return;
  }
  if (message.type === 'ready') {
    isReady = true;
    next(0);
  } else {
    // The player can have stopped, or changed, while the model ran.
    if (pending !== null && pending.source === currentSource() && !isFisheye()) {
      last = { ...pending, detections: message.detections };
      answerTimes = [...answerTimes, performance.now()].slice(-10);
    } else forgetPicture();
    pending = null;
    renderBoxes();
    next(waitAfter(message.ms));
  }
  renderState();
}

function start(): void {
  failure = '';
  isReady = false;
  worker = new Worker('analysis/worker.js');
  const started = worker;
  worker.onmessage = (event: MessageEvent<AnalysisAnswer>) => { if (worker === started) onAnswer(event.data); };
  worker.onerror = (event) => { if (worker === started) stop(event.message || 'worker'); };
  renderState();
}

/** Ends the worker, which frees the model's memory. */
function stop(reason = ''): void {
  worker?.terminate();
  worker = null;
  window.clearTimeout(timer);
  pending = null;
  failure = reason;
  byId('analysis_enabled').checked = false;
  forgetPicture();
  renderState();
}

function changeSettings(change: Partial<AnalysisSettings>): void {
  settings = { ...settings, ...change };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* storage blocked */ }
  analyzedTime = null; // also a paused picture again
  renderBoxes();
}

function renderClasses(): void {
  byId('analysis_classes').replaceChildren(...CLASS_NAMES.map((name) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = name;
    input.checked = settings.classes.includes(name);
    label.append(input, ' ', t(`analysis.${name}`));
    return label;
  }));
}

export function setupVideoAnalysis(): void {
  if (!IS_EXTENSION) return;
  let stored: string | null = null;
  try { stored = localStorage.getItem(SETTINGS_KEY); } catch { /* storage blocked */ }
  settings = parseSettings(stored);
  byId('analysis_control').hidden = false;
  byId('analysis_enabled').addEventListener('change', function (this: HTMLInputElement) { if (this.checked) start(); else stop(); });
  const boxes = byId('analysis_boxes');
  boxes.checked = settings.boxes;
  boxes.addEventListener('change', () => changeSettings({ boxes: boxes.checked }));
  const confidence = byId<HTMLSelectElement>('analysis_confidence');
  confidence.value = String(settings.minConfidence);
  confidence.addEventListener('change', () => changeSettings({ minConfidence: Number(confidence.value) }));
  renderClasses();
  byId('analysis_classes').addEventListener('change', () => {
    const chosen = Array.from(document.querySelectorAll<HTMLInputElement>('#analysis_classes input:checked'), ({ value }) => value as ClassName);
    changeSettings({ classes: chosen });
  });
  onLocaleChanged(() => {
    renderClasses();
    renderBoxes();
    renderState();
  });
}
