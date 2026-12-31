// Video analysis: runs the model, away from the page's own thread. Built by
// scripts/build.js twice, in the extension only: as analysis/worker.js for the
// processor, and as analysis/worker-gpu.js, where `onnxruntime-web/wasm` is
// replaced by the runtime for the graphics card (WebGPU).

import * as ort from 'onnxruntime-web/wasm';
import { fitInput, mergeParts, partsOf, readBoxes, toDetections, toInput, type ClassName, type Detection, type Part } from './detections';
import { MODELS, openModel, type ModelName } from './models';
import { brightnessOf, StillParts } from './stillParts';

/** Set by scripts/build.js. */
declare const IS_GPU: boolean;

export interface AnalysisRequest {
  picture: ImageBitmap;
  /** Which one, as what stands still is known for each. */
  camera: string;
  classes: ClassName[];
  minConfidence: number;
  /** Also in this many parts, for what is small. */
  columns: number;
  rows: number;
}
export type AnalysisAnswer =
  | { type: 'ready' }
  /** `runs`: how often the model worked, 0 when nothing has changed. */
  | { type: 'detections'; detections: Detection[]; ms: number; runs: number }
  | { type: 'error'; message: string };

const answer = (message: AnalysisAnswer): void => { (self as unknown as Worker).postMessage(message); };
const textOf = (error: unknown): string => String((error as Error)?.message ?? error);
const urlOf = (file: string): string => new URL(file, self.location.href).href;

const name = (new URL(self.location.href).searchParams.get('model') ?? 'nano') as ModelName;
const { file, inputSize } = MODELS[name];

// More threads need SharedArrayBuffer, which an extension page doesn't have.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: urlOf(IS_GPU ? 'ort-wasm-simd-threaded.asyncify.wasm' : 'ort-wasm-simd-threaded.wasm') };
if (IS_GPU) ort.env.webgpu.powerPreference = 'high-performance';

async function load(): Promise<ort.InferenceSession> {
  const model = name === 'nano' ? urlOf(file) : await openModel(name);
  if (model === null) throw new Error(`${file} is missing`);
  return ort.InferenceSession.create(model as string, { executionProviders: [IS_GPU ? 'webgpu' : 'wasm'] });
}
const session = load();
session.then(() => answer({ type: 'ready' }), (error) => answer({ type: 'error', message: textOf(error) }));

const canvas = new OffscreenCanvas(inputSize, inputSize);
const context = canvas.getContext('2d', { willReadFrequently: true })!;

const WHOLE: Part = { x: 0, y: 0, width: 1, height: 1 };
const cameras = new Map<string, StillParts<Detection[]>>();
const MAX_CAMERAS = 16;

async function analyze({ picture, camera, classes, minConfidence, columns, rows }: AnalysisRequest): Promise<AnalysisAnswer> {
  const model = await session;
  const started = performance.now();
  let runs = 0;
  const still = cameras.get(camera) ?? new StillParts<Detection[]>();
  cameras.delete(camera); // the last used is the last to go
  cameras.set(camera, still);
  if (cameras.size > MAX_CAMERAS) cameras.delete(cameras.keys().next().value!);
  still.use([columns, rows, minConfidence, classes, picture.width, picture.height].join());

  const look = async (part: Part, index: number): Promise<Detection[]> => {
    const [partWidth, partHeight] = [part.width * picture.width, part.height * picture.height];
    const { width, height } = fitInput(partWidth, partHeight, inputSize);
    context.drawImage(picture, part.x * picture.width, part.y * picture.height, partWidth, partHeight, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    const brightness = brightnessOf(pixels, width, height);
    const kept = still.resultOf(index, brightness, started);
    if (kept !== null) return kept;
    const input = new ort.Tensor('float32', toInput(pixels, width, height, inputSize), [1, 3, inputSize, inputSize]);
    const output = (await model.run({ [model.inputNames[0]]: input }))[model.outputNames[0]];
    const found = (part === WHOLE ? toDetections : readBoxes)(output.data as Float32Array, width, height, classes, minConfidence, inputSize);
    output.dispose();
    runs++;
    still.keep(index, brightness, started, found);
    return found;
  };

  try {
    const parts: { part: Part; found: Detection[] }[] = [];
    for (const [i, part] of partsOf(columns, rows).entries()) parts.push({ part, found: await look(part, i + 1) });
    const whole = await look(WHOLE, 0);
    return { type: 'detections', detections: parts.length > 0 ? mergeParts(whole, parts) : whole, ms: performance.now() - started, runs };
  } finally {
    picture.close();
  }
}

self.onmessage = (event: MessageEvent<AnalysisRequest>) => {
  analyze(event.data).then(answer, (error) => answer({ type: 'error', message: textOf(error) }));
};
