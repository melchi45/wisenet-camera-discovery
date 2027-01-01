// Keeps the floor plans in this browser -- SRS FR-2.32. IndexedDB, as a picture or two fill localStorage.

import { normalizePlan, type FloorPlan } from './floorPlan';
import { indexedStore } from './indexedStore';

const withStore = indexedStore('wisenet-floor-plans', 'plans');

/** By name. */
export async function keptPlans(): Promise<FloorPlan[]> {
  const all = await withStore('readonly', (store) => store.getAll());
  return all.map(normalizePlan).filter((plan): plan is FloorPlan => plan !== null).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export const keepPlan = (plan: FloorPlan): Promise<unknown> => withStore('readwrite', (store) => store.put(plan));
export const dropPlan = (id: string): Promise<unknown> => withStore('readwrite', (store) => store.delete(id));
