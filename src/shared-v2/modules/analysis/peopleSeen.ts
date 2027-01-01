// Video analysis: gives pictures of the people who are seen to the worker that
// compares them (FR-10). For the Tools tab and for the multi-camera view, which
// never analyze at the same time.

import { hasModel } from './models';
import { comparable, People } from './people';
import type { PeopleAnswer } from './peopleWorker';
import type { Track } from './tracker';

/** Of a person in the list, in pixels. */
const PICTURE_HEIGHT = 120;
/** Without work for this long, the worker and its model leave the memory. */
const IDLE_MS = 60_000;
const CHECK_MS = 15_000;

export const people = new People<HTMLCanvasElement>();

let isOn = false;
let worker: Worker | null = null;
let isStarting = false;
/** Another picture not before this. */
let notBefore = 0;
let lastUsed = 0;
let problem = '';
let pending: { add(vector: Float32Array): void } | null = null;
const listeners: (() => void)[] = [];

export const isComparing = (): boolean => isOn;
/** Why nobody is compared; empty when all is well. */
export const peopleProblem = (): string => problem;
export const onPeopleChanged = (listener: () => void): void => { listeners.push(listener); };
const changed = (): void => listeners.forEach((listener) => listener());

function endWorker(): void {
  worker?.terminate();
  worker = null;
  pending = null;
}

export function forgetPeople(): void {
  people.forgetAll();
  pending = null; // a late answer is about somebody who was forgotten
  changed();
}

/** Also after its model came or went. Off forgets everybody. */
export function setPeople(on: boolean): void {
  isOn = on;
  problem = '';
  endWorker();
  if (!on) people.forgetAll();
  changed();
}

async function startWorker(): Promise<void> {
  isStarting = true;
  const isHere = await hasModel('people');
  isStarting = false;
  if (!isOn || !isHere) return;
  const own = worker = new Worker('analysis/people.js');
  const fail = (reason: string): void => {
    if (worker !== own) return;
    endWorker();
    problem = reason;
    changed();
  };
  own.onerror = (event) => fail(event.message || 'worker');
  own.onmessage = ({ data }: MessageEvent<PeopleAnswer>) => {
    if (worker !== own) return;
    if (data.type === 'error') {
      fail(data.message);
      return;
    }
    notBefore = performance.now() + data.ms; // works at most half of the time
    pending?.add(data.vector);
    pending = null;
    changed();
  };
}

/** A copy of the picture that is analyzed, when somebody in it could be compared: the video has gone on when the boxes are known. */
export async function copyForPeople(picture: ImageBitmap): Promise<ImageBitmap | null> {
  if (!isOn || problem !== '') return null;
  lastUsed = performance.now();
  if (worker === null) {
    if (!isStarting) void startWorker();
    return null;
  }
  return pending === null && lastUsed >= notBefore ? createImageBitmap(picture) : null;
}

/** `copy`, from copyForPeople(), is closed here. */
export function notePeople(copy: ImageBitmap | null, tracks: readonly Track[], where: { camera: string; name: string; at: Date }): void {
  if (!isOn) {
    copy?.close();
    return;
  }
  const now = performance.now();
  people.stay(tracks, where.at, now);
  if (copy === null) return;
  const track = worker === null || pending !== null ? null : people.next(comparable(tracks, copy.width, copy.height), now);
  if (track === null) {
    copy.close();
    return;
  }
  const { x, y, width, height } = track.detection;
  const [left, top, wide, high] = [x * copy.width, y * copy.height, width * copy.width, height * copy.height];
  const picture = document.createElement('canvas');
  [picture.width, picture.height] = [Math.max(1, Math.round(PICTURE_HEIGHT * wide / high)), PICTURE_HEIGHT];
  picture.getContext('2d')!.drawImage(copy, left, top, wide, high, 0, 0, picture.width, picture.height);
  people.ask(track, now);
  const asked = pending = { add: (vector: Float32Array) => people.add(track, where, vector, picture, wide * high, performance.now()) };
  const own = worker!;
  createImageBitmap(copy, Math.floor(left), Math.floor(top), Math.ceil(wide), Math.ceil(high), { resizeWidth: 128, resizeHeight: 256, resizeQuality: 'medium' })
    .then((person) => own.postMessage(person, [person]), () => { if (pending === asked) pending = null; })
    .finally(() => copy.close());
}

window.setInterval(() => {
  if (worker !== null && performance.now() - lastUsed > IDLE_MS) endWorker();
  const before = people.list().length;
  people.forgetOld(performance.now());
  if (people.list().length !== before) changed();
}, CHECK_MS);
