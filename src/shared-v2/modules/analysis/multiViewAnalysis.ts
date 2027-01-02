// Video analysis (docs/video-analysis/ FR-7), extension only: the cameras of the
// multi-camera view take turns with one worker. multiViewDialog.ts owns the tiles.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { noteTileRule, type RecordedTile } from '../recording/multiViewRecording';
import { currentSettings, foundText, pauseForView } from './analysisControl';
import { BoxOverlay } from './analysisOverlay';
import { engineText, startEngine, type AnalysisEngine } from './analysisEngine';
import { noteObjects } from '../agent/observations';
import { shareFound } from './analysisSharing';
import type { Detection } from './detections';
import { copyForPeople, notePeople } from './peopleSeen';
import { pictureSourceOf, type PictureSource } from './pictureSource';
import { recordRule } from './ruleReport';
import { endSeen, noteSeen } from './seenStore';
import { classesToFind, RuleWatch, type Rule } from './rules';
import { rulesOf } from './rulesPanel';
import { MAX_LOST_S, seenIn, Tracker } from './tracker';
import { endCounts, noteCounts } from './usualStore';

declare var IS_EXTENSION: boolean;

export interface AnalyzedTile extends RecordedTile {
  readonly host: string;
}

/** While there is nothing to analyze. */
const IDLE_MS = 500;
/** A camera that waits its turn is not lost: this many turns are bridged. */
const BRIDGED_TURNS = 2.5;

interface Watched {
  overlay: BoxOverlay;
  source: PictureSource;
  detections: Detection[];
  /** `currentTime` of the last picture; null for a canvas. */
  time: number | null;
  /** When its last turn was, in ms of the page. */
  turn: number;
  follow: { tracker: Tracker; watch: RuleWatch; rules: readonly Rule[]; time: number } | null;
}

let tilesOf: () => AnalyzedTile[] = () => [];
let engine: AnalysisEngine | null = null;
let timer = 0;
let isReady = false;
let failure = '';
const watched = new Map<AnalyzedTile, Watched>();
let pending: { tile: AnalyzedTile; source: PictureSource; width: number; height: number; time: number; period: number; copy: ImageBitmap | null } | null = null;
let answerTimes: number[] = [];

function dropPending(): void {
  pending?.copy?.close();
  pending = null;
}
/** The last met rule. */
let lastEvent = '';

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;
/** As rulesPanel.ts names a camera; a tile shows channel 1. */
const cameraOf = ({ host }: AnalyzedTile): string => `${host}/1`;

function render(): void {
  let text = '';
  if (failure !== '') text = t('analysis.failed', { reason: failure });
  else if (engine !== null && !isReady) text = t('analysis.loading');
  else if (engine !== null && answerTimes.length === 0) text = t('analysis.waiting');
  else if (engine !== null) {
    const seconds = (answerTimes[answerTimes.length - 1] - answerTimes[0]) / 1000;
    const rate = seconds > 0 ? ((answerTimes.length - 1) / seconds).toFixed(1) : '–';
    text = t('analysis.running', { rate, found: foundText([...watched.values()].flatMap(({ detections }) => detections)) }) + (lastEvent === '' ? '' : ` · ${lastEvent}`);
  }
  const line = byId('multi_view_analysis_state');
  if (line.textContent !== text) line.textContent = text;
  line.title = engine === null ? '' : engineText();
}

function forget(tile: AnalyzedTile): void {
  watched.get(tile)?.overlay.remove();
  watched.delete(tile);
}

function next(ms: number): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void takePicture(), ms);
}

/** The camera whose last turn is the longest ago and that has a new picture. */
function nextTurn(): { tile: AnalyzedTile; source: PictureSource } | null {
  const tiles = tilesOf();
  for (const tile of [...watched.keys()]) if (!tiles.includes(tile) || pictureSourceOf(tile.player) !== watched.get(tile)!.source) forget(tile);
  const waiting = tiles.flatMap((tile) => {
    const source = pictureSourceOf(tile.player);
    const known = watched.get(tile);
    if (source === null || (known !== undefined && known.time !== null && known.time === (source as HTMLVideoElement).currentTime)) return []; // no new picture
    return [{ tile, source, turn: known?.turn ?? -Infinity }];
  });
  return waiting.sort((a, b) => a.turn - b.turn)[0] ?? null;
}

async function takePicture(): Promise<void> {
  const asked = engine;
  if (asked === null) return;
  const turn = document.hidden ? null : nextTurn();
  if (turn === null) {
    render();
    next(IDLE_MS);
    return;
  }
  const { tile, source } = turn;
  const now = performance.now();
  const known = watched.get(tile) ?? { overlay: new BoxOverlay(), source, detections: [], time: null, turn: now, follow: null };
  const period = (now - known.turn) / 1000;
  known.turn = now;
  watched.set(tile, known);
  try {
    const picture = await createImageBitmap(source);
    const copy = await copyForPeople(picture);
    if (engine !== asked) {
      picture.close();
      copy?.close();
      return;
    }
    known.time = source instanceof HTMLVideoElement ? source.currentTime : null;
    pending = { tile, source, width: picture.width, height: picture.height, time: known.time ?? now / 1000, period, copy };
    const { classes, minConfidence } = currentSettings();
    asked.analyze(picture, cameraOf(tile), classesToFind(classes, rulesOf(cameraOf(tile))), minConfidence, tilesOf().length);
  } catch {
    next(IDLE_MS); // the source went away or has no picture yet
  }
}

/** `period`: seconds since the camera's last turn, which grows with the number of cameras. */
function follow(tile: AnalyzedTile, known: Watched, time: number, period: number, weak: readonly Detection[], copy: ImageBitmap | null): void {
  const rules = rulesOf(cameraOf(tile));
  const bridged = Math.max(MAX_LOST_S, period * BRIDGED_TURNS);
  if (known.follow === null || known.follow.rules !== rules || time < known.follow.time || time - known.follow.time > bridged) {
    known.follow = { tracker: new Tracker(), watch: new RuleWatch(rules), rules, time };
  }
  const { tracker, watch } = known.follow;
  known.follow.time = time;
  const tracks = tracker.update(known.detections, time, bridged, weak);
  known.detections = seenIn(tracks);
  noteSeen(cameraOf(tile), known.detections.map(({ className }) => className));
  noteCounts(cameraOf(tile), tracks, currentSettings().classes);
  notePeople(copy, tracks, { camera: cameraOf(tile), name: tile.name, at: new Date() });
  noteObjects(cameraOf(tile), tracks);
  for (const event of watch.update(tracks, time, currentSettings().classes)) {
    recordRule(event, tile.host, '1', new Date());
    noteTileRule(tile);
    lastEvent = `${new Date().toLocaleTimeString()} ${tile.name}: ${event.rule.name}`;
  }
}

function onDetections(found: Detection[], weak: Detection[]): void {
  const known = pending === null ? undefined : watched.get(pending.tile);
  // The camera can have stopped, or left the page, while the model ran.
  if (pending !== null && known !== undefined && known.source === pending.source && pictureSourceOf(pending.tile.player) === pending.source) {
    const { tile, source, width, height, time, period, copy } = pending;
    pending.copy = null; // closed by follow()
    known.detections = found;
    answerTimes = [...answerTimes, performance.now()].slice(-10);
    follow(tile, known, time, period, weak, copy);
    const { detections } = known;
    shareFound(tile.host, 1, detections);
    if (currentSettings().boxes) known.overlay.draw(source, width, height, detections, rulesOf(cameraOf(tile)));
    else known.overlay.remove();
  }
  dropPending();
  render();
}

function start(): void {
  failure = '';
  isReady = false;
  lastEvent = '';
  answerTimes = [];
  pauseForView(true); // two at once would take a whole processor core
  const started = engine = startEngine(currentSettings(), {
    onReady() {
      isReady = true;
      dropPending();
      next(0);
      render();
    },
    onDetections(detections, weak) {
      onDetections(detections, weak);
      next(started.wait());
    },
    onError: stop,
  });
  render();
}

function stop(reason = ''): void {
  if (engine !== null) {
    pauseForView(false);
    endSeen();
    endCounts();
  }
  engine?.stop();
  engine = null;
  window.clearTimeout(timer);
  dropPending();
  failure = reason;
  byId('multi_view_analyze').checked = false;
  [...watched.keys()].forEach(forget);
  render();
}

/** The view was closed. */
export function stopViewAnalysis(): void {
  if (IS_EXTENSION) stop();
}

export function setupMultiViewAnalysis(tiles: () => AnalyzedTile[]): void {
  if (!IS_EXTENSION) return;
  tilesOf = tiles;
  byId('multi_view_analyze_field').hidden = false;
  byId('multi_view_analyze').addEventListener('change', function (this: HTMLInputElement) { if (this.checked) start(); else stop(); });
  onLocaleChanged(render);
}
