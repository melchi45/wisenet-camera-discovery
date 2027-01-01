// Video analysis: the models that can be chosen (docs/video-analysis/ FR-8). They
// are YOLOX, whose answer detections.ts reads. And the one that compares people
// (FR-10): YoutuReID. Used by the page and by the workers.
//
// Only the smallest is in the extension. The others come on a click from
// github.com, or from a file, and are known by their SHA-256. They are
// kept in the extension's own storage (origin private file system).

export const MODEL_NAMES = ['nano', 'tiny', 'small'] as const;
export type ModelName = (typeof MODEL_NAMES)[number];
/** All that is kept in the browser. */
export type StoredModel = ModelName | 'people';

interface Model { file: string; folder: string; inputSize: number; bytes: number; sha256: string }

const RELEASE = 'https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/';
/** Of one commit, so that the file stays the same. Git LFS: raw.githubusercontent.com has only a pointer. */
const OPENCV_ZOO = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/person_reid_youtureid/';
const FOLDER = 'analysis-models';

export const MODELS: Record<StoredModel, Model> = {
  nano: { file: 'yolox_nano.onnx', inputSize: 416, bytes: 3659407, sha256: '', folder: '' }, // in the extension, checked by scripts/build.js
  tiny: { file: 'yolox_tiny.onnx', inputSize: 416, bytes: 20219662, sha256: '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7', folder: RELEASE },
  small: { file: 'yolox_s.onnx', inputSize: 640, bytes: 35858002, sha256: 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063', folder: RELEASE },
  people: {
    file: 'person_reid_youtu_2021nov_int8bq.onnx', inputSize: 256, bytes: 29203236, sha256: '2b88597426335e6cd625119bdda090f9d3497bc80ba5b8a8910f65b8ccc09471', folder: OPENCV_ZOO,
  },
};

const folder = async (): Promise<FileSystemDirectoryHandle> => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });

/** Null when it is not on this PC, or not completely. */
export async function openModel(name: StoredModel): Promise<ArrayBuffer | null> {
  try {
    const file = await (await (await folder()).getFileHandle(MODELS[name].file)).getFile();
    return file.size === MODELS[name].bytes ? await file.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export async function hasModel(name: StoredModel): Promise<boolean> {
  if (name === 'nano') return true;
  try {
    return (await (await (await folder()).getFileHandle(MODELS[name].file)).getFile()).size === MODELS[name].bytes;
  } catch {
    return false;
  }
}

export async function deleteModel(name: StoredModel): Promise<void> {
  await (await folder()).removeEntry(MODELS[name].file).catch(() => {});
}

export class WrongModelError extends Error {}

/** Which of the models it is. Throws `WrongModelError`. */
export async function saveModel(data: ArrayBuffer): Promise<StoredModel> {
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const name = (Object.keys(MODELS) as StoredModel[]).find((one) => MODELS[one].sha256 === sha256);
  if (name === undefined) throw new WrongModelError();
  const writable = await (await (await folder()).getFileHandle(MODELS[name].file, { create: true })).createWritable();
  await writable.write(data);
  await writable.close();
  return name;
}

/** `onPart`: 0 to 1. */
export async function downloadModel(name: StoredModel, onPart: (part: number) => void): Promise<void> {
  const { file, folder: from, bytes } = MODELS[name];
  const response = await fetch(from + file, { credentials: 'omit' });
  if (!response.ok || response.body === null) throw new Error(`HTTP ${response.status}`);
  const data = new Uint8Array(bytes);
  let at = 0;
  const reader = response.body.getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    if (at + read.value.length > bytes) throw new WrongModelError();
    data.set(read.value, at);
    at += read.value.length;
    onPart(at / bytes);
  }
  if (await saveModel(data.buffer) !== name) throw new WrongModelError();
}
