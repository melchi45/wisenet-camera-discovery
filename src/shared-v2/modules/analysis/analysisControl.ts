// Video analysis (ROADMAP F40, docs/video-analysis/), extension only: the switch
// in the Tools tab. Takes pictures from the selected player, one at a time.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { state } from '../state';
import { BoxOverlay } from './analysisOverlay';
import { engineText, startEngine, type AnalysisEngine } from './analysisEngine';
import { CLASS_NAMES, countByClass, type ClassName, type Detection } from './detections';
import { KEEP_DAYS, parseSettings, SETTINGS_KEY, type AnalysisSettings } from './analysisSettings';
import { isLive } from '../recording/cameraRecording';
import { openSeenSearch } from '../recording/recordingsDialog';
import { noteObjects } from '../agent/observations';
import { setupAnalysisSharing, shareFound } from './analysisSharing';
import { mountAnalysisSettings } from './engineSettings';
import { setupPeopleDialog } from './peopleDialog';
import { copyForPeople, notePeople, setPeople } from './peopleSeen';
import { mountPeopleSettings } from './peopleSettings';
import { pictureSourceOf, type PictureSource } from './pictureSource';
import { reportRule, timeOf } from './ruleReport';
import { classesToFind, RuleWatch } from './rules';
import { rulesOf, selectedCamera, setupRulesPanel, syncRulesPanel } from './rulesPanel';
import { endSeen, noteSeen, setKeepDays } from './seenStore';
import { MAX_LOST_S, seenIn, Tracker } from './tracker';
import { setupUsualDialog } from './usualDialog';
import { endCounts, noteCounts, setCounting } from './usualStore';

declare var IS_EXTENSION: boolean;

/** While there is nothing to analyze. */
const IDLE_MS = 500;

const overlay = new BoxOverlay();
let settings: AnalysisSettings = parseSettings(null);
/** The multi-camera view analyzes now. */
let isPaused = false;
let engine: AnalysisEngine | null = null;
let timer = 0;
let isReady = false;
let failure = '';
/** What the last answer was about; null after a stop. */
let last: { source: PictureSource; width: number; height: number; detections: Detection[] } | null = null;
let analyzedTime: number | null = null;
let answerTimes: number[] = [];
/** Follows the objects of one camera; null until its first picture. */
let watch: { camera: string; tracker: Tracker; rules: RuleWatch; time: number } | null = null;

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;

const isFisheye = (): boolean => Boolean((state.getSelectedPlayer() as any)?.fisheye);

const currentSource = (): PictureSource | null => pictureSourceOf(state.getSelectedPlayer());

export function foundText(detections: readonly Detection[]): string {
  const counts = countByClass(detections);
  return counts.length === 0 ? t('analysis.nothing') : counts.map(([name, count]) => `${t(`analysis.${name}`)} ${count}`).join(', ');
}

function renderState(): void {
  let text = '';
  if (engine !== null || failure !== '') {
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
  const used = engine !== null && last !== null ? engineText() : '';
  const usedLine = byId('analysis_engine');
  if (usedLine.textContent !== used) usedLine.textContent = used;
}

function renderBoxes(): void {
  if (last === null || !settings.boxes) overlay.remove();
  else overlay.draw(last.source, last.width, last.height, last.detections, rulesOf(selectedCamera()));
}

/** Classes, confidence and boxes: the same for the multi-camera view. */
export const currentSettings = (): AnalysisSettings => settings;

export function pauseForView(paused: boolean): void {
  isPaused = paused;
}

function forgetPicture(): void {
  last = null;
  watch = null;
  analyzedTime = null;
  answerTimes = [];
  renderBoxes();
}

const next = (ms: number): void => {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void takePicture(), ms);
};

async function takePicture(): Promise<void> {
  const asked = engine;
  if (asked === null) return;
  const source = isFisheye() ? null : currentSource();
  syncRulesPanel();
  if (last !== null && last.source !== source) forgetPicture(); // stopped, or another camera
  if (source === null || document.hidden || isPaused) {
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
    const copy = await copyForPeople(picture);
    if (engine !== asked) { // stopped meanwhile
      picture.close();
      copy?.close();
      return;
    }
    analyzedTime = time;
    pending = { source, width: picture.width, height: picture.height, camera: selectedCamera(), time: time ?? performance.now() / 1000, copy };
    asked.analyze(picture, pending.camera, classesToFind(settings.classes, rulesOf(pending.camera)), settings.minConfidence);
  } catch {
    next(IDLE_MS); // the source went away or has no picture yet
  }
}

let pending: { source: PictureSource; width: number; height: number; camera: string; time: number; copy: ImageBitmap | null } | null = null;

function dropPending(): void {
  pending?.copy?.close();
  pending = null;
}

/** A jump in the video (seek, reconnect) starts again: nobody walked that far. */
const MAX_GAP_S = 5;

/** Returns what is seen. */
function followRules({ camera, time, copy }: NonNullable<typeof pending>, detections: readonly Detection[], weak: readonly Detection[]): Detection[] {
  if (watch === null || watch.camera !== camera || time < watch.time || time - watch.time > MAX_GAP_S) {
    watch = { camera, tracker: new Tracker(), rules: new RuleWatch(rulesOf(camera)), time };
  }
  watch.time = time;
  const tracks = watch.tracker.update(detections, time, MAX_LOST_S, weak);
  const player = state.getSelectedPlayer() as any;
  notePeople(copy, tracks, { camera, name: camera.replace(/\/1$/, ''), at: timeOf(player) });
  noteObjects(camera, tracks);
  const seen = seenIn(tracks);
  if (isLive(player)) { // the time of Playback is another one
    noteSeen(camera, seen.map(({ className }) => className));
    noteCounts(camera, tracks, settings.classes);
  }
  watch.rules.update(tracks, time, settings.classes).forEach(reportRule);
  return seen;
}

function onDetections(found: Detection[], weak: Detection[]): void {
  // The player can have stopped, or changed, while the model ran.
  if (pending !== null && pending.source === currentSource() && pending.camera === selectedCamera() && !isFisheye()) {
    const detections = followRules(pending, found, weak);
    pending.copy = null; // closed
    const { source, width, height } = pending;
    last = { source, width, height, detections };
    answerTimes = [...answerTimes, performance.now()].slice(-10);
    const player = state.getSelectedPlayer() as any;
    shareFound(String(player?.hostname ?? ''), Number(player?.channel) || 1, detections);
  } else forgetPicture();
  dropPending();
  renderBoxes();
  renderState();
}

function start(): void {
  failure = '';
  isReady = false;
  const started = engine = startEngine(settings, {
    onReady() {
      isReady = true;
      dropPending();
      analyzedTime = null;
      next(0);
      renderState();
    },
    onDetections(detections, weak) {
      onDetections(detections, weak);
      next(started.wait());
    },
    onError: stop,
  });
  renderState();
}

/** Ends the worker, which frees the model's memory. */
function stop(reason = ''): void {
  engine?.stop();
  engine = null;
  endSeen();
  endCounts();
  window.clearTimeout(timer);
  dropPending();
  failure = reason;
  byId('analysis_enabled').checked = false;
  forgetPicture();
  renderState();
}

/** Of the ⚙️ Settings: another model or device needs another worker. */
function changeEngine(change: Partial<AnalysisSettings>): void {
  changeSettings(change);
  if (engine === null) return;
  stop();
  byId('analysis_enabled').checked = true;
  start();
}

export function mountEngineSettings(containerId: string): void {
  mountAnalysisSettings(containerId, () => settings, changeEngine);
  mountPeopleSettings('settings_analysis', () => settings.people, (people) => {
    changeSettings({ people });
    setPeople(people);
  });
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

/** FR-11: keeping when something was seen, and the way to search in it. */
function setupSeen(): void {
  const keep = byId<HTMLSelectElement>('analysis_keep');
  const fill = (): void => {
    keep.replaceChildren(...KEEP_DAYS.map((days) => new Option(days === 0 ? t('seen.off') : t('seen.days', { n: days }), String(days))));
    keep.value = String(settings.keepDays);
  };
  fill();
  onLocaleChanged(fill);
  const apply = (): void => {
    setKeepDays(settings.keepDays);
    setCounting(settings.keepDays > 0, settings.unusual);
  };
  apply();
  keep.addEventListener('change', () => {
    changeSettings({ keepDays: Number(keep.value) });
    apply();
  });
  window.addEventListener('pagehide', () => {
    endSeen();
    endCounts();
  });
  byId('analysis_search').addEventListener('click', () => openSeenSearch());
  setupUsualDialog(() => settings.keepDays > 0, {
    get: () => settings.unusual,
    set: (unusual) => {
      changeSettings({ unusual });
      apply();
    },
  });
}

export function setupVideoAnalysis(): void {
  if (!IS_EXTENSION) return;
  let stored: string | null = null;
  try { stored = localStorage.getItem(SETTINGS_KEY); } catch { /* storage blocked */ }
  settings = parseSettings(stored);
  byId('analysis_control').hidden = false;
  setupAnalysisSharing();
  setupPeopleDialog();
  setPeople(settings.people);
  setupSeen();
  byId('analysis_enabled').addEventListener('change', function (this: HTMLInputElement) { if (this.checked) start(); else stop(); });
  const boxes = byId('analysis_boxes');
  boxes.checked = settings.boxes;
  boxes.addEventListener('change', () => changeSettings({ boxes: boxes.checked }));
  const confidence = byId<HTMLSelectElement>('analysis_confidence');
  confidence.value = String(settings.minConfidence);
  confidence.addEventListener('change', () => changeSettings({ minConfidence: Number(confidence.value) }));
  setupRulesPanel(() => {
    const source = isFisheye() ? null : currentSource();
    if (source === null) return null;
    const isVideo = source instanceof HTMLVideoElement;
    return { source, width: isVideo ? source.videoWidth : source.width, height: isVideo ? source.videoHeight : source.height };
  }, () => {
    watch = null; // the rules changed
    analyzedTime = null;
    renderBoxes();
  });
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
