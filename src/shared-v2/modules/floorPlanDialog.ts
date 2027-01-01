// The "Floor plan" dialog -- SRS FR-2.32 (ROADMAP F51): cameras on a picture of the building, with their
// state (FR-2.21, extension only). A click plays a camera; in "Arrange" it is moved instead.

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import type { CheckTarget } from './deviceCheck';
import { setupDialog, type DialogController } from './dialog';
import { downloadText, fileName } from './discoveryExport';
import { MAX_PLANS, parsePlans, placed, refreshed, removed, serializePlans, type FloorPlan, type PlacedCamera } from './floorPlan';
import { dropPlan, keepPlan, keptPlans } from './floorPlanStore';
import { isSameDevice } from './savedDevices';
import { followSiteStatus, statusOf, unfollowSiteStatus } from './siteStatusDialog';

/** The last one that was shown. */
const SHOWN_KEY = 'wisenet-floor-plan';
/** Enough to read room names, and about 300 KB. */
const MAX_WIDTH = 2000;
const STEP = 0.01;
const SIGNS = { ok: '✓', attention: '!', down: '✕', unknown: '?' };

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const button = (id: string): HTMLButtonElement => byId<HTMLButtonElement>(id);

let dialog: DialogController;
let listed: () => CheckTarget[] = () => [];
let plans: FloorPlan[] = [];
let shownId = '';
/** In "Arrange": the marker that Remove and the arrow keys mean. */
let chosen: PlacedCamera | null = null;
let message: () => string = () => '';

const shown = (): FloorPlan | undefined => plans.find(({ id }) => id === shownId);
const isArranging = (): boolean => byId<HTMLInputElement>('plan_edit').checked;
const deviceKey = ({ mac, ip }: { mac: string; ip: string }): string => mac || ip;

function tell(text: () => string): void {
  message = text;
  byId('plan_message').textContent = text();
}

/** Keeps the changed plan; what is on the screen stays also when the disk is full, and says so. */
async function change(plan: FloorPlan): Promise<void> {
  plans = plans.some(({ id }) => id === plan.id) ? plans.map((one) => (one.id === plan.id ? plan : one)) : [...plans, plan];
  render();
  await keepPlan(plan).catch(() => tell(() => t('plan.notKept')));
}

function markerOf(camera: PlacedCamera): HTMLButtonElement {
  const isListed = listed().some((one) => isSameDevice(one, camera));
  const status = statusOf(camera.mac);
  const level = status?.level ?? 'unknown';
  const marker = document.createElement('button');
  marker.type = 'button';
  marker.className = 'plan-camera';
  marker.dataset.level = level;
  marker.dataset.key = deviceKey(camera);
  marker.classList.toggle('chosen', isArranging() && chosen !== null && isSameDevice(chosen, camera));
  marker.style.left = `${camera.x * 100}%`;
  marker.style.top = `${camera.y * 100}%`;
  const state = status?.text ?? (isListed ? t('plan.unknown') : t('plan.notListed'));
  marker.title = `${camera.name} (${camera.ip}) – ${state}`;
  marker.setAttribute('aria-label', marker.title);
  const name = document.createElement('span');
  name.textContent = camera.name || camera.ip;
  marker.append(SIGNS[level], name);
  return marker;
}

function renderMarkers(): void {
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.plan-camera')?.dataset.key;
  const box = byId('plan_cameras');
  box.replaceChildren(...(shown()?.cameras ?? []).map(markerOf));
  if (focused !== undefined) Array.from(box.querySelectorAll<HTMLElement>('.plan-camera')).find(({ dataset }) => dataset.key === focused)?.focus();
}

function render(): void {
  const plan = shown();
  const select = byId<HTMLSelectElement>('plan_select');
  select.replaceChildren(...plans.map(({ id, name }) => new Option(name || '–', id)));
  select.value = shownId;
  select.disabled = plans.length === 0;
  const image = byId<HTMLImageElement>('plan_image');
  if (plan !== undefined && image.src !== plan.image) image.src = plan.image;
  image.alt = plan?.name ?? '';
  byId('plan_picture').hidden = plan === undefined;
  byId('plan_empty').hidden = plan !== undefined;
  byId('plan_arrange').hidden = plan === undefined || !isArranging();
  byId('plan_picture').classList.toggle('arranging', isArranging());
  byId<HTMLInputElement>('plan_edit').disabled = plan === undefined;
  button('plan_export').disabled = plans.length === 0;
  const name = byId<HTMLInputElement>('plan_name');
  if (document.activeElement !== name) name.value = plan?.name ?? '';
  const free = plan === undefined ? [] : listed().filter((one) => !plan.cameras.some((camera) => isSameDevice(camera, one)));
  const cameras = byId<HTMLSelectElement>('plan_camera');
  const before = cameras.value;
  cameras.replaceChildren(new Option(t('plan.choose', { count: free.length }), ''), ...free.map((one) => new Option(`${one.name} (${one.ip})`, deviceKey(one))));
  cameras.value = free.some((one) => deviceKey(one) === before) ? before : '';
  button('plan_remove').disabled = chosen === null;
  renderMarkers();
}

function show(id: string): void {
  shownId = id;
  chosen = null;
  try { localStorage.setItem(SHOWN_KEY, id); } catch { /* storage blocked */ }
  render();
}

/** Drawn again: smaller, without what a file carries besides the picture, and white where it is transparent. */
async function pictureOf(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // An SVG without a size of its own has none to go by.
    const [width, height] = [image.naturalWidth || MAX_WIDTH, image.naturalHeight || MAX_WIDTH];
    const scale = Math.min(1, MAX_WIDTH / Math.max(width, height));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.9);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function addPicture(file: File): Promise<void> {
  if (plans.length >= MAX_PLANS) return tell(() => t('plan.tooMany', { count: MAX_PLANS }));
  const image = await pictureOf(file);
  if (image === null) return tell(() => t('plan.noPicture'));
  tell(() => '');
  const plan: FloorPlan = { id: crypto.randomUUID(), name: file.name.replace(/\.[^.]+$/, '').slice(0, 100), image, cameras: [] };
  byId<HTMLInputElement>('plan_edit').checked = true;
  await change(plan);
  show(plan.id);
}

async function importPlans(file: File): Promise<void> {
  const read = parsePlans(await file.text());
  if (read === null || read.length === 0) return tell(() => t('plan.noFile'));
  tell(() => t('plan.imported', { count: read.length }));
  for (const plan of read) await change(plan); // the same plan is replaced
  show(read[0].id);
}

/** Where in the picture, in parts of it. */
function placeOf({ clientX, clientY }: MouseEvent): { x: number; y: number } {
  const { left, top, width, height } = byId('plan_image').getBoundingClientRect();
  return { x: (clientX - left) / width, y: (clientY - top) / height };
}

const cameraOf = (marker: HTMLElement | null): PlacedCamera | undefined => shown()?.cameras.find((one) => deviceKey(one) === marker?.dataset.key);
const markerAt = (event: Event): HTMLElement | null => (event.target as HTMLElement).closest<HTMLElement>('.plan-camera');

function move(camera: PlacedCamera, x: number, y: number): void {
  const plan = placed(shown()!, camera, x, y);
  chosen = plan.cameras.find((one) => isSameDevice(one, camera))!;
  void change(plan);
}

function removeChosen(): void {
  if (chosen === null) return;
  const plan = removed(shown()!, chosen);
  chosen = null;
  void change(plan);
}

function setupPicture(play: (camera: PlacedCamera) => boolean): void {
  const box = byId('plan_picture');
  /** A press that became a drag is no click. */
  let drag: { camera: PlacedCamera; marker: HTMLElement; startX: number; startY: number; isMoving: boolean } | null = null;
  box.addEventListener('pointerdown', (event) => {
    const marker = markerAt(event);
    const camera = cameraOf(marker);
    if (!isArranging() || event.button !== 0 || marker === null || camera === undefined) return;
    drag = { camera, marker, startX: event.clientX, startY: event.clientY, isMoving: false };
    box.setPointerCapture(event.pointerId);
  });
  box.addEventListener('pointermove', (event) => {
    if (drag === null) return;
    if (!drag.isMoving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    drag.isMoving = true;
    const { x, y } = placeOf(event);
    drag.marker.style.left = `${Math.min(1, Math.max(0, x)) * 100}%`;
    drag.marker.style.top = `${Math.min(1, Math.max(0, y)) * 100}%`;
  });
  /** The click that follows goes to the picture, because of the capture. */
  let isHandled = false;
  box.addEventListener('pointerup', (event) => {
    if (drag === null) return;
    const { camera, isMoving } = drag;
    drag = null;
    isHandled = true;
    setTimeout(() => { isHandled = false; }, 0);
    if (isMoving) {
      const { x, y } = placeOf(event);
      move(camera, x, y);
    } else {
      chosen = camera;
      render();
    }
  });
  box.addEventListener('pointercancel', () => {
    drag = null;
    renderMarkers();
  });
  box.addEventListener('click', (event) => {
    if (isHandled) return;
    const camera = cameraOf(markerAt(event));
    if (!isArranging()) {
      if (camera === undefined) return;
      if (play(camera)) dialog.close();
      else tell(() => t('plan.cantPlay', { name: camera.name || camera.ip }));
    } else if (camera !== undefined) { // by keyboard
      chosen = camera;
      render();
    } else {
      const select = byId<HTMLSelectElement>('plan_camera');
      const device = listed().find((one) => deviceKey(one) === select.value);
      if (device === undefined) {
        chosen = null;
        render();
        return;
      }
      const { x, y } = placeOf(event);
      const next = select.selectedIndex;
      move({ ...device, mac: device.mac.toUpperCase(), x, y }, x, y);
      // The next one is ready to be placed.
      select.selectedIndex = Math.min(next, select.options.length - 1);
    }
  });
  box.addEventListener('keydown', (event) => {
    const camera = cameraOf(markerAt(event));
    if (!isArranging() || camera === undefined) return;
    const way = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] }[event.key];
    if (way !== undefined) move(camera, camera.x + way[0], camera.y + way[1]);
    else if (event.key === 'Delete') {
      chosen = camera;
      removeChosen();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
}

function onFile(opener: string, field: string, read: (file: File) => Promise<void>): void {
  const input = byId<HTMLInputElement>(field);
  byId(opener).addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = ''; // the same file can be chosen again
    if (file !== undefined) void read(file);
  });
}

async function openPlans(): Promise<void> {
  tell(() => '');
  byId<HTMLInputElement>('plan_edit').checked = false;
  render();
  dialog.open(byId('plan_select'));
  try {
    plans = await keptPlans();
  } catch {
    tell(() => t('plan.notKept'));
  }
  const now = listed();
  for (const plan of plans) {
    const fresh = refreshed(plan, now);
    if (fresh !== plan) await change(fresh);
  }
  let last: string | null = null;
  try { last = localStorage.getItem(SHOWN_KEY); } catch { /* storage blocked */ }
  show((plans.find(({ id }) => id === last) ?? plans[0])?.id ?? '');
  if (dialog.isOpen()) followSiteStatus(renderMarkers);
}

/** `play`: false when the camera is not in the list now. */
export function setupFloorPlan(listedDevices: () => CheckTarget[], play: (camera: { mac: string; ip: string }) => boolean): void {
  listed = listedDevices;
  dialog = setupDialog('plan_modal', unfollowSiteStatus);
  byId('discovery_plan').addEventListener('click', () => void openPlans());
  byId<HTMLSelectElement>('plan_select').addEventListener('change', function () { show(this.value); });
  byId('plan_edit').addEventListener('change', () => {
    chosen = null;
    render();
  });
  byId('plan_name').addEventListener('change', function () {
    const plan = shown();
    if (plan !== undefined) void change({ ...plan, name: (this as HTMLInputElement).value.trim() });
  });
  byId('plan_remove').addEventListener('click', removeChosen);
  byId('plan_delete').addEventListener('click', () => {
    const plan = shown();
    if (plan === undefined || !window.confirm(t('plan.deleteAsk', { name: plan.name }))) return;
    plans = plans.filter((one) => one !== plan);
    void dropPlan(plan.id).catch(() => tell(() => t('plan.notKept')));
    show(plans[0]?.id ?? '');
  });
  byId('plan_export').addEventListener('click', () => downloadText(fileName('wisenet-floor-plans', 'json', new Date()), serializePlans(plans), 'application/json'));
  onFile('plan_add', 'plan_picture_file', addPicture);
  onFile('plan_import', 'plan_import_file', importPlans);
  setupPicture(play);
  onLocaleChanged(() => {
    tell(message);
    render();
  });
}
