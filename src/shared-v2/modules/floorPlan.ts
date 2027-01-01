// Floor plans: a picture of the building with cameras on it -- SRS FR-2.32 (ROADMAP F51). DOM-free rules
// and the file format; floorPlanDialog.ts draws them, floorPlanStore.ts keeps them. Never holds credentials.

import { isIpv4, isSameDevice } from './savedDevices';

/** `x`, `y`: the place in parts of the picture, 0 to 1. `mac` '' when unknown. */
export interface PlacedCamera { mac: string; ip: string; name: string; x: number; y: number }
/** `image`: a data URL of a PNG, JPEG or WebP picture. */
export interface FloorPlan { id: string; name: string; image: string; cameras: PlacedCamera[] }
type Device = Pick<PlacedCamera, 'mac' | 'ip' | 'name'>;

const FILE_KIND = 'wisenet-floor-plans';
export const MAX_PLANS = 100;
const MAX_CAMERAS = 1000;
/** About 15 MB of picture. */
const MAX_IMAGE = 20_000_000;

const place = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null);

/** Null when it can't be used. An SVG or an address is refused: only pictures that this page drew itself. */
export function normalizePlan(value: any): FloorPlan | null {
  if (typeof value !== 'object' || value === null || typeof value.id !== 'string' || !/^[\w-]{1,64}$/.test(value.id)) return null;
  if (typeof value.image !== 'string' || value.image.length > MAX_IMAGE || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value.image)) return null;
  const text = (one: unknown, max: number): string => (typeof one === 'string' ? one.trim().slice(0, max) : '');
  const plan: FloorPlan = { id: value.id, name: text(value.name, 100), image: value.image, cameras: [] };
  for (const one of Array.isArray(value.cameras) ? value.cameras.slice(0, MAX_CAMERAS) : []) {
    const [ip, x, y] = [text(one?.ip, 15), place(one?.x), place(one?.y)];
    if (isIpv4(ip) && x !== null && y !== null) plan.cameras = placed(plan, { mac: text(one.mac, 17).toUpperCase(), ip, name: text(one.name, 100) }, x, y).cameras;
  }
  return plan;
}

/** The plan with the camera at this place; one that was on it already moves. */
export function placed(plan: FloorPlan, { mac, ip, name }: Device, x: number, y: number): FloorPlan {
  const camera: PlacedCamera = { mac: mac.toUpperCase(), ip, name, x: place(x) ?? 0, y: place(y) ?? 0 };
  const index = plan.cameras.findIndex((one) => isSameDevice(one, camera));
  const cameras = index === -1 ? [...plan.cameras, camera].slice(0, MAX_CAMERAS) : plan.cameras.map((one, i) => (i === index ? camera : one));
  return { ...plan, cameras };
}

export const removed = (plan: FloorPlan, device: { mac: string; ip: string }): FloorPlan => ({ ...plan, cameras: plan.cameras.filter((one) => !isSameDevice(one, device)) });

/** Names and addresses as the cameras have them now, by MAC. The same plan when nothing changed. */
export function refreshed(plan: FloorPlan, listed: readonly Device[]): FloorPlan {
  let isChanged = false;
  const cameras = plan.cameras.map((camera) => {
    const now = listed.find((one) => isSameDevice(one, camera));
    if (now === undefined || (now.name === camera.name && now.ip === camera.ip && (camera.mac !== '' || now.mac === ''))) return camera;
    isChanged = true;
    return { ...camera, name: now.name || camera.name, ip: now.ip, mac: camera.mac || now.mac.toUpperCase() };
  });
  return isChanged ? { ...plan, cameras } : plan;
}

export const serializePlans = (plans: readonly FloorPlan[]): string => JSON.stringify({ kind: FILE_KIND, version: 1, plans });

/** Null when `text` is no file of floor plans; unusable ones are left out. */
export function parsePlans(text: string): FloorPlan[] | null {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.kind !== FILE_KIND || !Array.isArray(parsed.plans)) return null;
    return parsed.plans.slice(0, MAX_PLANS).map(normalizePlan).filter((plan: FloorPlan | null) => plan !== null);
  } catch {
    return null;
  }
}
