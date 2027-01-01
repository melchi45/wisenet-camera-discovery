// "Ask about the cameras" (docs/ai-requests/, ROADMAP F65 and F66), extension only:
// a panel at the right edge that takes a request in plain words. NN_Analysis on this
// PC answers it over MCP, or another AI service that the user chose.

import { getOnvifToastSettings } from '../../../component/settings-dashboard/settings-dashboard';
import { onLocaleChanged, t, type MessageKey } from '../../../component/i18n/i18n';
import { BoxOverlay } from '../analysis/analysisOverlay';
import type { ClassName } from '../analysis/detections';
import { NativeHttp } from '../nativeHttp';
import { addOnvifHistoryEntry } from '../onvifEventHistory';
import { showEventToast } from '../onvifEventToast';
import { camerasNow, jpegOf, letterOf, shownCameras, type AskedCamera } from './agentCameras';
import { MissingProgramError, NoHostError, openHostTransport } from './hostTransport';
import { McpClient } from './mcpClient';
import { readAnswer, readSentence, type ProgramAnswer, type ProgramMatch, type ProgramSentence } from './programAnswer';
import { askService, KeyError, SERVICE_IDS, SERVICES, serviceUrl, type ServiceId } from './services';

declare var IS_EXTENSION: boolean;
declare var chrome: any;

type Chosen = 'program' | ServiceId;

const KEY = 'wisenet-ai-panel';
/** Between two pictures of a request that goes on. */
const PERIOD_MS = 2000;
const MAX_FAILURES = 5;
const HIGHLIGHT = '#f97316';
const HIGHLIGHT_MS = 5000;
const SERVICE_SIDE = 1024;
const MAX_SERVICE_CAMERAS = 9;
const CROP_HEIGHT = 90;
const MAX_CROPS = 12;
const MAX_ENTRIES = 100;
const EXAMPLES: MessageKey[] = ['ai.example1', 'ai.example2', 'ai.example3'];

const byId = <T extends HTMLElement = HTMLInputElement>(id: string): T => document.getElementById(id) as T;

let client: McpClient | null = null;
/** nn_mcp can look at pictures itself. */
let seesPictures = false;
/** It has the tool `ask`: nn_mcp 0.1.1 with tools.ckpt. */
let answersQuestions = false;
/** The request that goes on. */
let watch: { session: string; timer: number; failures: number; stopButton: HTMLButtonElement } | null = null;
let asking: AbortController | null = null;
const highlights = new Map<string, { overlay: BoxOverlay; timer: number }>();
/** Of the services, in the memory of this window only. */
const keys = new Map<ServiceId, string>();
const allowed = new Set<ServiceId>();

interface Kept { service: Chosen; isClosed: boolean; models: Partial<Record<ServiceId, string>>; otherUrl: string }

function kept(): Kept {
  let raw: any = null;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch { /* as if nothing was kept */ }
  const models: Kept['models'] = {};
  for (const id of SERVICE_IDS) if (typeof raw?.models?.[id] === 'string') models[id] = raw.models[id];
  return { service: SERVICE_IDS.includes(raw?.service) ? raw.service : 'program', isClosed: raw?.isClosed === true, models, otherUrl: typeof raw?.otherUrl === 'string' ? raw.otherUrl : '' };
}

function keep(change: Partial<Kept>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...kept(), ...change }));
  } catch { /* until the window closes */ }
}

const chosen = (): Chosen => byId<HTMLSelectElement>('ai_service').value as Chosen;
const serviceName = (id: ServiceId): string => SERVICES[id].name || new URL(serviceUrl(byId('ai_url').value) ?? 'http://?').hostname;

// --- The log ------------------------------------------------------------------------

function addEntry(text: string, kind: 'request' | 'answer' | 'problem'): HTMLElement {
  const entry = document.createElement('div');
  entry.className = `ai-entry ai-${kind}`;
  const line = document.createElement('p');
  line.textContent = text;
  entry.append(line);
  const log = byId('ai_log');
  log.append(entry);
  while (log.children.length > MAX_ENTRIES) log.firstElementChild!.remove();
  log.scrollTop = log.scrollHeight;
  return entry;
}

const objectText = (type: string): string => (type === 'vehicle' ? t('ai.vehicle') : t(`analysis.${type as ClassName}`));
const timeText = (seconds: number): string => (seconds >= 60 ? t('ai.minutes', { n: Math.round(seconds / 6) / 10 }) : t('ai.seconds', { n: Math.round(seconds) }));

function cropOf(camera: AskedCamera, { x, y, width, height }: ProgramMatch): HTMLCanvasElement {
  const { picture } = camera;
  const [wide, high] = [Math.max(1, width * picture.width), Math.max(1, height * picture.height)];
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.max(1, Math.min(CROP_HEIGHT * 2, Math.round(CROP_HEIGHT * wide / high))), CROP_HEIGHT];
  canvas.getContext('2d')!.drawImage(picture, x * picture.width, y * picture.height, wide, high, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function highlight(camera: AskedCamera, matches: readonly ProgramMatch[]): void {
  const known = highlights.get(camera.id) ?? { overlay: new BoxOverlay(), timer: 0 };
  window.clearTimeout(known.timer);
  known.overlay.remove();
  if (matches.length === 0) {
    highlights.delete(camera.id);
    return;
  }
  highlights.set(camera.id, known);
  known.overlay.draw(camera.source, camera.picture.width, camera.picture.height, matches.map(({ type, ...box }) => ({ className: type as ClassName, ...box })), [], HIGHLIGHT);
  known.timer = window.setTimeout(() => {
    known.overlay.remove();
    highlights.delete(camera.id);
  }, HIGHLIGHT_MS);
}

function matchText(answer: ProgramAnswer, { seconds, likeness, like }: ProgramMatch, nameOf: (id: string) => string): string {
  return answer.kind === 'loiter' ? t('ai.stays', { time: timeText(seconds) }) : t('ai.alike', { camera: nameOf(like), percent: Math.round(likeness * 100) });
}

function addCrops(entry: HTMLElement, answer: ProgramAnswer, cameras: readonly AskedCamera[], onlyNew: boolean): void {
  const row = document.createElement('div');
  row.className = 'ai-crops';
  for (const { id, matches } of answer.cameras) {
    const camera = cameras.find((one) => one.id === id);
    if (camera === undefined) continue;
    for (const match of matches) {
      if ((onlyNew && !match.isNew) || row.children.length >= MAX_CROPS) continue;
      const crop = cropOf(camera, match);
      crop.title = camera.name;
      row.append(crop);
    }
  }
  if (row.children.length > 0) entry.append(row);
  byId('ai_log').scrollTop = byId('ai_log').scrollHeight;
}

// --- NN_Analysis --------------------------------------------------------------------

function renderService(): void {
  const service = chosen();
  const isProgram = service === 'program';
  byId('ai_access').hidden = isProgram;
  byId('ai_url_row').hidden = service !== 'other';
  byId('ai_program_hint').hidden = !isProgram;
  if (!isProgram) {
    byId('ai_model').value = kept().models[service] ?? SERVICES[service].model;
    byId('ai_key').value = keys.get(service) ?? '';
    byId('ai_allow').checked = allowed.has(service);
  }
  byId('ai_allow_text').textContent = isProgram ? '' : t('ai.allow', { service: SERVICES[service].name || t('ai.other') });
}

function renderAsking(): void {
  byId('ai_send').textContent = t(asking === null ? 'ai.send' : 'ai.cancel');
  byId('ai_log').setAttribute('aria-busy', String(asking !== null));
}

async function connect(): Promise<McpClient> {
  if (client !== null) return client;
  const own = new McpClient(await openHostTransport());
  try {
    const tools = await own.connect(chrome.runtime.getManifest().version);
    if (!tools.some(({ name }) => name === 'analyze')) throw new Error(`${own.server.name}: no tool "analyze"`);
    answersQuestions = tools.some(({ name }) => name === 'ask');
    const status = await own.call('status', {});
    seesPictures = status?.pictures === true;
    byId('ai_program_state').textContent = t('ai.connected', { name: `${own.server.name} ${own.server.version}` });
  } catch (error) {
    own.close();
    throw error;
  }
  own.onEnd = (reason) => {
    if (client !== own) return;
    client = null;
    byId('ai_program_state').textContent = '';
    if (watch !== null) {
      stopWatch();
      addEntry(t('ai.ended', { reason }), 'problem');
    }
  };
  return client = own;
}

/** With objects, the program needs no picture. */
const sentCameras = (cameras: readonly AskedCamera[]): object[] => cameras.map(({ id, name, objects, picture }) => ({
  id, name, time: Date.now(), ...(objects !== null ? { objects } : { picture: { mimeType: 'image/jpeg', data: jpegOf(picture) } }),
}));

function stopWatch(): void {
  if (watch === null) return;
  const { session, timer, stopButton } = watch;
  watch = null;
  window.clearTimeout(timer);
  stopButton.remove();
  void client?.call('stop', { session }).catch(() => {}); // the program forgets it by itself too
}

/** What is new, in the panel, the event history and as a popup. */
function report(answer: ProgramAnswer, cameras: readonly AskedCamera[], nameOf: (id: string) => string): void {
  for (const { id, matches } of answer.cameras) {
    const camera = cameras.find((one) => one.id === id);
    if (camera === undefined) continue;
    highlight(camera, matches);
    let isShown = false; // one popup per camera, as they cover the video
    for (const match of matches.filter(({ isNew }) => isNew)) {
      const source = `${objectText(match.type)} · ${matchText(answer, match, nameOf)}`;
      addCrops(addEntry(`${new Date().toLocaleTimeString()} ${camera.name}: ${source}`, 'answer'), { ...answer, cameras: [{ id, count: 1, matches: [match] }] }, cameras, true);
      addOnvifHistoryEntry({ at: new Date(), device: camera.host, event: t('ai.event'), source, topic: `ai/${answer.kind}` });
      const { enabled, durationSec } = getOnvifToastSettings();
      if (enabled && !isShown) showEventToast({ title: t('ai.event'), message: `${camera.name}: ${source}`, tone: 'warn', durationMs: durationSec * 1000 });
      isShown = true;
    }
  }
}

async function goOn(): Promise<void> {
  const own = watch;
  if (own === null || client === null) return;
  const cameras = camerasNow();
  try {
    // Without a camera (stopped, or the window is small) nothing is asked; who was there is forgotten after a while.
    if (cameras.length > 0 && (seesPictures || cameras.every(({ objects }) => objects !== null))) {
      const answer = readAnswer(await client.call('analyze', { session: own.session, cameras: sentCameras(cameras) }));
      if (watch !== own) return;
      report(answer, cameras, (id) => cameras.find((one) => one.id === id)?.name ?? id);
    }
    own.failures = 0;
  } catch (error) {
    if (watch !== own) return;
    if (++own.failures >= MAX_FAILURES) {
      stopWatch();
      addEntry(t('ai.ended', { reason: String((error as Error)?.message ?? error) }), 'problem');
      return;
    }
  }
  own.timer = window.setTimeout(() => void goOn(), PERIOD_MS);
}

/** What is no search, count or watch: a calculation, or what the program can't do. Null when it says nothing. */
async function sentenceOf(program: McpClient, question: string, cameras: readonly AskedCamera[]): Promise<ProgramSentence | null> {
  if (!answersQuestions) return null;
  try {
    return readSentence(await program.call('ask', { question, cameras: sentCameras(cameras) }));
  } catch {
    return null; // e.g. too long for its model: then it was not understood
  }
}

async function askProgram(request: string, cameras: readonly AskedCamera[], signal: AbortSignal): Promise<void> {
  const program = await connect();
  if (signal.aborted) return;
  const unseen = cameras.filter(({ objects }) => objects === null);
  if (unseen.length > 0 && !seesPictures) {
    addEntry(t('ai.needsAnalysis'), 'problem');
    return;
  }
  const answer = readAnswer(await program.call('analyze', { request, cameras: sentCameras(cameras) }));
  if (signal.aborted) {
    if (answer.session !== '') void program.call('stop', { session: answer.session }).catch(() => {});
    return;
  }
  const nameOf = (id: string): string => cameras.find((one) => one.id === id)?.name ?? id;
  const object = answer.kind === 'none' ? '' : objectText(answer.object);
  if (answer.kind === 'none') {
    const sentence = await sentenceOf(program, request, cameras);
    if (signal.aborted) return;
    if (sentence === null) return void addEntry(t('ai.notUnderstood'), 'problem');
    const entry = addEntry(sentence.text, 'answer');
    const basis = [...sentence.cameras.map(nameOf), ...sentence.sums.filter((sum) => sum !== sentence.text)].join(' · ');
    if (basis !== '') {
      const by = document.createElement('p');
      by.className = 'ai-by';
      by.textContent = basis;
      entry.append(by);
    }
  } else if (answer.session === '') {
    const found = answer.cameras.filter(({ count }) => count > 0);
    const total = found.reduce((sum, { count }) => sum + count, 0);
    const list = (answer.kind === 'count' ? answer.cameras : found).map(({ id, count }) => `${nameOf(id)}: ${count}`).join(', ');
    const entry = addEntry(found.length === 0 ? t('ai.nothing', { object }) : t(answer.kind === 'count' ? 'ai.counted' : 'ai.found', { object, total, cameras: list }), 'answer');
    if (answer.kind === 'find') addCrops(entry, answer, cameras, false);
    answer.cameras.forEach(({ id, matches }) => highlight(cameras.find((one) => one.id === id)!, matches));
  } else {
    stopWatch(); // one at a time
    const entry = addEntry(answer.kind === 'loiter' ? t('ai.watchStay', { object, time: timeText(answer.seconds) }) : t('ai.watchSame'), 'answer');
    if (answer.needsVectors) {
      const hint = document.createElement('p');
      hint.textContent = t('ai.needsPeople');
      entry.append(hint);
    }
    const stopButton = document.createElement('button');
    stopButton.type = 'button';
    stopButton.className = 'ai-stop';
    stopButton.textContent = t('ai.stop');
    stopButton.addEventListener('click', () => {
      stopWatch();
      addEntry(t('ai.stopped'), 'answer');
      byId('ai_request').focus();
    });
    entry.append(stopButton);
    watch = { session: answer.session, timer: 0, failures: 0, stopButton };
    report(answer, cameras, nameOf);
    watch.timer = window.setTimeout(() => void goOn(), PERIOD_MS);
  }
}

// --- Another service ----------------------------------------------------------------

async function askOther(id: ServiceId, request: string, cameras: readonly AskedCamera[], signal: AbortSignal): Promise<void> {
  const url = id === 'other' ? serviceUrl(byId('ai_url').value) : SERVICES[id].url;
  const model = byId('ai_model').value.trim();
  const key = byId('ai_key').value.trim();
  if (url === null) return void addEntry(t('ai.wrongUrl'), 'problem');
  if (model === '' || (key === '' && id !== 'other')) return void addEntry(t('ai.needsKey'), 'problem');
  if (!byId('ai_allow').checked) return void addEntry(t('ai.needsAllow', { service: serviceName(id) }), 'problem');
  const sent = cameras.slice(0, MAX_SERVICE_CAMERAS).map((camera, i) => ({ letter: letterOf(i), name: camera.name, jpeg: jpegOf(camera.picture, SERVICE_SIDE), objects: camera.objects }));
  const text = await askService({ id, url, model, key }, request, sent, signal);
  if (signal.aborted) return;
  const entry = addEntry(text, 'answer');
  const by = document.createElement('p');
  by.className = 'ai-by';
  by.textContent = t('ai.by', { service: serviceName(id), n: sent.length });
  entry.append(by);
}

async function ask(): Promise<void> {
  if (asking !== null) {
    asking.abort();
    asking = null;
    renderAsking();
    return;
  }
  const input = byId<HTMLTextAreaElement>('ai_request');
  const request = input.value.trim();
  if (request === '') return;
  const cameras = camerasNow();
  addEntry(request, 'request');
  if (cameras.length === 0) {
    addEntry(t('ai.noCamera'), 'problem');
    return;
  }
  input.value = '';
  const own = asking = new AbortController();
  renderAsking();
  const service = chosen();
  try {
    if (service === 'program') await askProgram(request, cameras, own.signal);
    else await askOther(service, request, cameras, own.signal);
  } catch (error) {
    if (!own.signal.aborted) {
      if (error instanceof MissingProgramError) addEntry(t('ai.missing', { folder: error.folder }), 'problem');
      else if (error instanceof NoHostError) addEntry(t('ai.noHost'), 'problem');
      else if (error instanceof KeyError) addEntry(t('ai.refused', { service: serviceName(service as ServiceId) }), 'problem');
      else addEntry(t('ai.failed', { reason: String((error as Error)?.message ?? error) }), 'problem');
      if (input.value === '') input.value = request; // to try again
    }
  }
  if (asking !== own) return;
  asking = null;
  renderAsking();
}

// --- The panel ----------------------------------------------------------------------

function renderCameras(): void {
  if (byId('ai_panel').hidden) return;
  const text = shownCameras().map(({ name }, i) => `${letterOf(i)}: ${name}`).join(' · ') || t('ai.noCamera');
  if (byId('ai_cameras').textContent !== text) byId('ai_cameras').textContent = text;
}

function show(isOpen: boolean): void {
  byId('ai_panel').hidden = !isOpen;
  document.body.classList.toggle('has-ai-panel', isOpen);
  byId('ai_button').setAttribute('aria-expanded', String(isOpen));
  window.dispatchEvent(new Event('resize')); // the video gets another size
  renderCameras();
}

export function setupAgentPanel(): void {
  if (!IS_EXTENSION || typeof chrome === 'undefined' || !chrome.runtime?.connectNative) return;
  const select = byId<HTMLSelectElement>('ai_service');
  const settings = kept();
  byId('ai_button').hidden = false;
  byId('ai_button').addEventListener('click', () => {
    const isOpen = byId('ai_panel').hidden;
    show(isOpen);
    keep({ isClosed: !isOpen });
    if (isOpen) byId('ai_request').focus();
  });
  byId('ai_close').addEventListener('click', () => {
    show(false);
    keep({ isClosed: true });
    byId('ai_button').focus();
  });
  select.value = settings.service;
  byId('ai_url').value = settings.otherUrl;
  select.addEventListener('change', () => {
    keep({ service: chosen() });
    renderService();
  });
  byId('ai_url').addEventListener('change', () => keep({ otherUrl: byId('ai_url').value.trim() }));
  byId('ai_url').addEventListener('input', () => { // the permission was for the address before
    allowed.delete('other');
    byId('ai_allow').checked = false;
  });
  byId('ai_model').addEventListener('change', () => keep({ models: { ...kept().models, [chosen()]: byId('ai_model').value.trim() } }));
  byId('ai_key').addEventListener('input', () => keys.set(chosen() as ServiceId, byId('ai_key').value));
  byId('ai_allow').addEventListener('change', () => {
    if (byId('ai_allow').checked) allowed.add(chosen() as ServiceId);
    else allowed.delete(chosen() as ServiceId);
  });
  byId('ai_send').addEventListener('click', () => void ask());
  byId('ai_request').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (asking === null) void ask();
  });
  byId('ai_examples').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest('button');
    if (button === null) return;
    byId('ai_request').value = button.textContent ?? '';
    byId('ai_request').focus();
  });
  const render = (): void => {
    byId('ai_examples').replaceChildren(...EXAMPLES.map((key) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t(key);
      return button;
    }));
    renderService();
    renderAsking();
    renderCameras();
  };
  onLocaleChanged(render);
  render();
  window.setInterval(renderCameras, 2000);
  // With the program on this PC the panel shows by itself, until it is closed.
  const http = new NativeHttp();
  void http.findAgent().then(({ found, folder }) => {
    byId('ai_program_state').textContent = found ? '' : t('ai.missing', { folder });
    if (found && !settings.isClosed && settings.service === 'program') show(true);
  }, () => { /* no native host, or an older one: asking tells */ }).finally(() => http.close());
}
