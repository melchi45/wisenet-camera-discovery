// FR-6.15 (src/shared-v2/-only): the "waiting for video" loader over each
// player. Requested directly by the user: the player package's own
// `<div id="loader" class="loader">` stayed on screen after playback had
// stopped, and must only appear while the session is still alive (or being
// judged) but no video is being shown -- e.g. a delayed stream, or RTSP
// GET_PARAMETER keep-alives continuing with no video arriving.
//
// Why the page owns it now (docs/window-ui/DESIGN.md "FR-6.15"): the package
// creates that div from its RTP `waiting` signal only. It appends a new div
// on every `waiting: true` (never checking for an existing one), skips the
// `waiting: false` removal entirely once its readyState is STOPPED, and
// removes with `document.querySelectorAll(...)` + `this.removeChild(...)`,
// which throws for a div belonging to another player. So a loader created
// just before Stop could never be removed. The page therefore sets the
// element's `loading = false` (playerEvents.ts) and draws its own overlay from
// signals it can see (via playerEventHub.ts -- the element keeps only one
// listener per event type):
//  - the element's `statechange` readyState (PLAYING = may show; STOPPED /
//    PAUSED / STEP = never shows, and hides at once);
//  - real frame progress, sampled every POLL_MS: the <video>'s presented
//    frame count / currentTime, plus the element's `timestamp` events and
//    `statistics` events with a video fps above zero (canvas renderer);
//  - the package's `waiting` event (video, waiting: true) as an early hint;
//  - `close` hides; the selected player's `rtsp` events only feed the
//    "connection alive" sub-text.

import { subscribePlayerEvent } from './playerEventHub';

declare var RTSPOverWebSocketPlayState: any;

const POLL_MS = 500;
/** No frame for this long while PLAYING → show. Also the grace period after
 *  PLAYING starts, so a normal start doesn't flash the loader. */
const STALL_MS = 2500;
/** An RTSP message (keep-alive or otherwise) newer than this counts as a
 *  live session in the sub-text. */
const SESSION_ALIVE_MS = 70000;

interface LoaderState {
  element: HTMLElement;
  overlay: HTMLElement | null;
  playing: boolean;
  lastProgressAt: number;
  lastRtspAt: number;
  waitingHint: boolean;
  frameCount: number;
  currentTime: number;
  shown: boolean;
}

const players = new Map<HTMLElement, LoaderState>();
let enabled = true;
let pollTimer: number | null = null;

function now(): number {
  return performance.now();
}

function createOverlay(): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'stream-loader';
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');
  overlay.hidden = true;
  const card = document.createElement('div');
  card.className = 'stream-loader-card';
  const ring = document.createElement('span');
  ring.className = 'stream-loader-ring';
  ring.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'stream-loader-text';
  text.textContent = 'Waiting for video…';
  const detail = document.createElement('span');
  detail.className = 'stream-loader-detail';
  card.append(ring, text, detail);
  overlay.append(card);
  return overlay;
}

/** The package's own loader div(s) inside this element, left over from
 *  before `loading = false` took effect. */
function removePackageLoaders(element: HTMLElement): void {
  element.querySelectorAll(':scope > div#loader.loader').forEach((div) => div.remove());
}

function setShown(entry: LoaderState, shown: boolean, detail = ''): void {
  if (shown && entry.overlay === null) {
    entry.overlay = createOverlay();
    entry.element.append(entry.overlay);
  }
  if (entry.overlay === null) {
    entry.shown = false;
    return;
  }
  const detailEl = entry.overlay.querySelector('.stream-loader-detail');
  if (detailEl !== null && detailEl.textContent !== detail) {
    detailEl.textContent = detail;
  }
  if (entry.shown === shown) return;
  entry.shown = shown;
  entry.overlay.hidden = !shown;
  entry.element.classList.toggle('stream-stalled', shown);
}

/** Samples every <video> inside the element; true if any advanced. */
function sampleVideoProgress(entry: LoaderState): boolean {
  let frames = 0;
  let time = 0;
  entry.element.querySelectorAll('video').forEach((video) => {
    const quality = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
    frames += quality ? quality.totalVideoFrames : 0;
    time += Number.isFinite(video.currentTime) ? video.currentTime : 0;
  });
  const advanced = frames !== entry.frameCount || time !== entry.currentTime;
  entry.frameCount = frames;
  entry.currentTime = time;
  return advanced;
}

function noteProgress(entry: LoaderState): void {
  entry.lastProgressAt = now();
  entry.waitingHint = false;
  if (entry.shown) setShown(entry, false);
}

function evaluate(entry: LoaderState): void {
  if (!entry.element.isConnected) {
    players.delete(entry.element);
    return;
  }
  if (!enabled || !entry.playing) {
    setShown(entry, false);
    return;
  }
  if (sampleVideoProgress(entry)) {
    noteProgress(entry);
    return;
  }
  const stalledFor = now() - entry.lastProgressAt;
  if (!entry.waitingHint && stalledFor < STALL_MS) {
    return;
  }
  const seconds = Math.max(1, Math.round(stalledFor / 1000));
  const sessionAlive = entry.lastRtspAt > 0 && now() - entry.lastRtspAt < SESSION_ALIVE_MS;
  setShown(entry, true, `No video for ${seconds}s${sessionAlive ? ' · connection alive' : ''}`);
}

function ensurePolling(): void {
  const anyPlaying = [...players.values()].some((entry) => entry.playing || entry.shown);
  if (anyPlaying && pollTimer === null) {
    pollTimer = window.setInterval(() => players.forEach(evaluate), POLL_MS);
  } else if (!anyPlaying && pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function onStateChange(entry: LoaderState, readyState: unknown): void {
  const playing = readyState === RTSPOverWebSocketPlayState.PLAYING;
  if (playing && !entry.playing) {
    // Fresh start (Play / Resume / after a step): restart the grace period.
    entry.lastProgressAt = now();
    entry.waitingHint = false;
    sampleVideoProgress(entry);
  }
  entry.playing = playing;
  if (!playing) {
    entry.waitingHint = false;
    setShown(entry, false);
    removePackageLoaders(entry.element);
  }
  ensurePolling();
}

export function trackStreamLoader(element: HTMLElement): void {
  if (players.has(element)) return;
  const entry: LoaderState = {
    element,
    overlay: null,
    playing: false,
    lastProgressAt: now(),
    lastRtspAt: 0,
    waitingHint: false,
    frameCount: 0,
    currentTime: 0,
    shown: false,
  };
  players.set(element, entry);
}

/** The tracked entry for an event's player element (the package's
 *  dispatchEvent() sets `target`, never `currentTarget`). */
function entryFor(event: any): LoaderState | undefined {
  const target = event?.target as HTMLElement | null;
  return target ? players.get(target) : undefined;
}

function subscribe(): void {
  subscribePlayerEvent('statechange', (evt) => {
    const entry = entryFor(evt);
    if (entry) onStateChange(entry, evt?.detail?.readyState);
  });
  subscribePlayerEvent('close', (evt) => {
    const entry = entryFor(evt);
    if (entry) onStateChange(entry, RTSPOverWebSocketPlayState.STOPPED);
  });
  subscribePlayerEvent('timestamp', (evt) => {
    const entry = entryFor(evt);
    if (entry) noteProgress(entry);
  });
  subscribePlayerEvent('statistics', (evt) => {
    const entry = entryFor(evt);
    const stats = evt?.detail?.statistics;
    if (entry && stats && stats.media === 'video' && Number(stats.fps) > 0) noteProgress(entry);
  });
  subscribePlayerEvent('rtsp', (evt) => {
    const entry = entryFor(evt);
    if (entry) entry.lastRtspAt = now();
  });
  subscribePlayerEvent('waiting', (evt) => {
    const entry = entryFor(evt);
    const detail = evt?.detail;
    if (!entry || !detail || detail.media !== 'video' || !entry.playing) return;
    if (detail.waiting === true) {
      entry.waitingHint = true;
      evaluate(entry);
    } else if (detail.waiting === false) {
      entry.waitingHint = false;
    }
  });
}

/** `#use_waiting_icon` ("Use Loading Icon when onwait state"). */
export function setStreamLoaderEnabled(value: boolean): void {
  enabled = value;
  players.forEach(evaluate);
}

/** Test/diagnostic hook: is the loader currently shown for `element`? */
export function isStreamLoaderShown(element: HTMLElement): boolean {
  return players.get(element)?.shown === true;
}

export function setupStreamLoader(): void {
  subscribe();
  document.querySelectorAll<HTMLElement>('rtsp-over-websocket').forEach((element) => {
    removePackageLoaders(element);
    trackStreamLoader(element);
  });
  const checkbox = document.getElementById('use_waiting_icon') as HTMLInputElement | null;
  if (checkbox !== null) {
    checkbox.checked = true;
    checkbox.addEventListener('change', () => setStreamLoaderEnabled(checkbox.checked));
  }
}
