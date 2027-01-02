// Looking through what will be hidden, and adding to it, before a copy is saved
// (docs/recording/ FR-14): over the video of the "Recordings" dialog.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { hide } from './hiddenCopy';
import { drawnAt, type Area, type DrawnArea, type FoundAreas } from './hideAreas';

/** An area for one moment holds this long before and after it. */
const MOMENT_S = 2;
/** Smaller is a click by mistake. */
const MIN_SIZE = 0.01;

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const isChecked = (id: string): boolean => byId<HTMLInputElement>(id).checked;

interface Review { found: FoundAreas; from: number; to: number; drawn: DrawnArea[] }
let review: Review | null = null;
let isDrawing = false;
/** What is being drawn. */
let corner: { x: number; y: number } | null = null;
let current: Area | null = null;

const video = (): HTMLVideoElement => byId<HTMLVideoElement>('recordings_video');
const canvas = (): HTMLCanvasElement => byId<HTMLCanvasElement>('hide_canvas');

function areasAt({ found, drawn }: Review, second: number): Area[] {
  return [...found.at(second, isChecked('hide_vehicles') ? ['person', 'vehicle'] : ['person']), ...drawnAt(drawn, second)];
}

/** The canvas lies exactly on the picture, without the black beside it. */
function place(): boolean {
  const { clientWidth, clientHeight, videoWidth, videoHeight, offsetLeft, offsetTop } = video();
  if (videoWidth === 0 || clientWidth === 0) return false;
  const scale = Math.min(clientWidth / videoWidth, clientHeight / videoHeight);
  const [width, height] = [videoWidth * scale, videoHeight * scale];
  const own = canvas();
  Object.assign(own.style, { left: `${offsetLeft + (clientWidth - width) / 2}px`, top: `${offsetTop + (clientHeight - height) / 2}px`, width: `${width}px`, height: `${height}px` });
  if (own.width !== videoWidth) own.width = videoWidth;
  if (own.height !== videoHeight) own.height = videoHeight;
  return true;
}

function draw(): void {
  if (review === null) return;
  if (place()) {
    const { width, height } = canvas();
    const context = canvas().getContext('2d')!;
    context.clearRect(0, 0, width, height);
    const second = video().currentTime;
    if (second >= review.from && second <= review.to) hide(context, video(), areasAt(review, second), width, height);
    if (current !== null) {
      context.strokeStyle = '#3b82f6';
      context.lineWidth = Math.max(2, width / 400);
      context.strokeRect(current.x * width, current.y * height, current.width * width, current.height * height);
    }
  }
  requestAnimationFrame(draw);
}

function render(): void {
  byId('hide_panel').hidden = canvas().hidden = review === null;
  if (review === null) return;
  const { found, drawn } = review;
  byId('hide_found').textContent = `${t('hide.found', { people: found.count('person'), vehicles: found.count('vehicle') })}${isDrawing ? ` ${t('hide.draw')}` : ''}`;
  byId<HTMLButtonElement>('hide_undo').disabled = drawn.length === 0;
  byId('hide_undo').textContent = t('hide.undo', { count: drawn.length });
  byId<HTMLButtonElement>('hide_save').disabled = !isChecked('hide_checked');
  canvas().classList.toggle('drawing', isDrawing);
}

/** Whoever changes what is hidden has to look again. */
function changed(): void {
  byId<HTMLInputElement>('hide_checked').checked = false;
  render();
}

function endDrawing(): void {
  isDrawing = false;
  corner = current = null;
  render();
}

export function showHidePanel(found: FoundAreas, from: number, to: number): void {
  const isShown = review !== null;
  review = { found, from, to, drawn: [] };
  for (const id of ['hide_checked', 'hide_vehicles', 'hide_sound']) byId<HTMLInputElement>(id).checked = false;
  endDrawing();
  video().currentTime = from;
  if (!isShown) requestAnimationFrame(draw);
}

export function closeHidePanel(): void {
  review = null;
  endDrawing();
}

/** What was chosen, for as long as the copy is made. */
export function hideChoice(): { withSound: boolean; areasAt: (second: number) => Area[] } | null {
  if (review === null || !isChecked('hide_checked')) return null;
  const { found, from, to, drawn } = review;
  const kept: Review = { found, from, to, drawn: [...drawn] };
  const kinds = isChecked('hide_vehicles') ? ['person', 'vehicle'] as const : ['person'] as const;
  return { withSound: isChecked('hide_sound'), areasAt: (second) => [...found.at(second, kinds), ...drawnAt(kept.drawn, second)] };
}

function setupDrawing(): void {
  const own = canvas();
  const at = ({ clientX, clientY }: PointerEvent): { x: number; y: number } => {
    const { left, top, width, height } = own.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (clientX - left) / width)), y: Math.min(1, Math.max(0, (clientY - top) / height)) };
  };
  own.addEventListener('pointerdown', (event) => {
    if (!isDrawing || event.button !== 0) return;
    corner = at(event);
    own.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  own.addEventListener('pointermove', (event) => {
    if (corner === null) return;
    const { x, y } = at(event);
    current = { x: Math.min(x, corner.x), y: Math.min(y, corner.y), width: Math.abs(x - corner.x), height: Math.abs(y - corner.y) };
  });
  own.addEventListener('pointerup', () => {
    if (corner === null || review === null) return;
    if (current !== null && current.width >= MIN_SIZE && current.height >= MIN_SIZE) {
      const now = video().currentTime;
      const span = byId<HTMLSelectElement>('hide_span').value;
      const { from, to } = review;
      review.drawn.push({ ...current, ...(span === 'moment' ? { from: now - MOMENT_S, to: now + MOMENT_S } : { from: span === 'after' ? now : from, to }) });
      byId<HTMLInputElement>('hide_checked').checked = false;
      endDrawing();
    } else corner = current = null; // once more
  });
  own.addEventListener('pointercancel', () => { corner = current = null; });
}

export function setupHidePanel(save: () => void): void {
  setupDrawing();
  byId('hide_add').addEventListener('click', () => {
    isDrawing = !isDrawing;
    corner = current = null;
    if (isDrawing) video().pause();
    render();
  });
  byId('hide_undo').addEventListener('click', () => {
    review?.drawn.pop();
    changed();
  });
  byId('hide_vehicles').addEventListener('change', changed);
  byId('hide_checked').addEventListener('change', render);
  byId('hide_cancel').addEventListener('click', closeHidePanel);
  byId('hide_save').addEventListener('click', save);
  // The part, and not what comes behind it, which shows everybody.
  video().addEventListener('timeupdate', () => { if (review !== null && !video().paused && video().currentTime > review.to) video().pause(); });
  onLocaleChanged(render);
}
