// Video analysis: runs the model, away from the page's own thread. Built by
// scripts/build.js twice, in the extension only: as analysis/worker.js for the
// processor, and as analysis/worker-gpu.js, where `onnxruntime-web/wasm` is
// replaced by the runtime for the graphics card (WebGPU).

import * as ort from 'onnxruntime-web/wasm';
import { fitInput, mergeParts, partsOf, readBoxes, toDetections, toInput, type ClassName, type Detection, type Part } from './detections';
import { MODELS, openModel, type ModelName } from './models';

/** Set by scripts/build.js. */
declare const IS_GPU: boolean;

export interface AnalysisRequest {
  picture: ImageBitmap;
  classes: ClassName[];
  minConfidence: number;
  /** Also in this many parts, for what is small. */
  columns: number;
  rows: number;
}
export type AnalysisAnswer =
  | { type: 'ready' }
  | { type: 'detections'; detections: Detection[]; ms: number }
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

async function run<T>(picture: ImageBitmap, part: Part, read: (output: Float32Array, width: number, height: number) => T): Promise<T> {
  const model = await session;
  const [partWidth, partHeight] = [part.width * picture.width, part.height * picture.height];
  const { width, height } = fitInput(partWidth, partHeight, inputSize);
  context.drawImage(picture, part.x * picture.width, part.y * picture.height, partWidth, partHeight, 0, 0, width, height);
  const input = new ort.Tensor('float32', toInput(context.getImageData(0, 0, width, height).data, width, height, inputSize), [1, 3, inputSize, inputSize]);
  const output = (await model.run({ [model.inputNames[0]]: input }))[model.outputNames[0]];
  const result = read(output.data as Float32Array, width, height);
  output.dispose();
  return result;
}

async function analyze({ picture, classes, minConfidence, columns, rows }: AnalysisRequest): Promise<AnalysisAnswer> {
  const started = performance.now();
  try {
    let detections = await run(picture, { x: 0, y: 0, width: 1, height: 1 }, (output, width, height) => toDetections(output, width, height, classes, minConfidence, inputSize));
    const parts: { part: Part; found: Detection[] }[] = [];
    for (const part of partsOf(columns, rows)) {
      parts.push({ part, found: await run(picture, part, (output, width, height) => readBoxes(output, width, height, classes, minConfidence, inputSize)) });
    }
    if (parts.length > 0) detections = mergeParts(detections, parts);
    return { type: 'detections', detections, ms: performance.now() - started };
  } finally {
    picture.close();
  }
}

self.onmessage = (event: MessageEvent<AnalysisRequest>) => {
  analyze(event.data).then(answer, (error) => answer({ type: 'error', message: textOf(error) }));
};
