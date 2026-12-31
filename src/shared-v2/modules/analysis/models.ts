// Video analysis: the models that can be chosen (docs/video-analysis/ FR-8). All
// are YOLOX, whose answer detections.ts reads. Used by the page and by the worker.
//
// Only the smallest is in the extension. The others come on a click from the
// makers' release page, or from a file, and are known by their SHA-256. They are
// kept in the extension's own storage (origin private file system).

export const MODEL_NAMES = ['nano', 'tiny', 'small'] as const;
export type ModelName = (typeof MODEL_NAMES)[number];

interface Model { file: string; inputSize: number; bytes: number; sha256: string }

const RELEASE = 'https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/';
const FOLDER = 'analysis-models';

export const MODELS: Record<ModelName, Model> = {
  nano: { file: 'yolox_nano.onnx', inputSize: 416, bytes: 3659407, sha256: '' }, // in the extension, checked by scripts/build.js
  tiny: { file: 'yolox_tiny.onnx', inputSize: 416, bytes: 20219662, sha256: '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7' },
  small: { file: 'yolox_s.onnx', inputSize: 640, bytes: 35858002, sha256: 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063' },
};

const folder = async (): Promise<FileSystemDirectoryHandle> => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });

/** Null when it is not on this PC, or not completely. */
export async function openModel(name: ModelName): Promise<ArrayBuffer | null> {
  try {
    const file = await (await (await folder()).getFileHandle(MODELS[name].file)).getFile();
    return file.size === MODELS[name].bytes ? await file.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export async function hasModel(name: ModelName): Promise<boolean> {
  if (name === 'nano') return true;
  try {
    return (await (await (await folder()).getFileHandle(MODELS[name].file)).getFile()).size === MODELS[name].bytes;
  } catch {
    return false;
  }
}

export async function deleteModel(name: ModelName): Promise<void> {
  await (await folder()).removeEntry(MODELS[name].file).catch(() => {});
}

export class WrongModelError extends Error {}

/** Which of the models it is. Throws `WrongModelError`. */
export async function saveModel(data: ArrayBuffer): Promise<ModelName> {
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const name = MODEL_NAMES.find((one) => MODELS[one].sha256 === sha256);
  if (name === undefined) throw new WrongModelError();
  const writable = await (await (await folder()).getFileHandle(MODELS[name].file, { create: true })).createWritable();
  await writable.write(data);
  await writable.close();
  return name;
}

/** `onPart`: 0 to 1. */
export async function downloadModel(name: ModelName, onPart: (part: number) => void, signal: AbortSignal): Promise<void> {
  const { file, bytes } = MODELS[name];
  const response = await fetch(RELEASE + file, { signal, credentials: 'omit' });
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
