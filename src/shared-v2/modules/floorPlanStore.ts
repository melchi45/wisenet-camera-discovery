// Keeps the floor plans in this browser -- SRS FR-2.32. IndexedDB, as a picture or two fill localStorage.

import { normalizePlan, type FloorPlan } from './floorPlan';

const STORE = 'plans';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wisenet-floor-plans', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = ask(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result); // a full disk is told only here
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** By name. */
export async function keptPlans(): Promise<FloorPlan[]> {
  const all = await withStore('readonly', (store) => store.getAll());
  return all.map(normalizePlan).filter((plan): plan is FloorPlan => plan !== null).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export const keepPlan = (plan: FloorPlan): Promise<unknown> => withStore('readwrite', (store) => store.put(plan));
export const dropPlan = (id: string): Promise<unknown> => withStore('readwrite', (store) => store.delete(id));
