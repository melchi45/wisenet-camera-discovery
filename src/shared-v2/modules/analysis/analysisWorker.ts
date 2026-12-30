// Video analysis: runs the model, away from the page's own thread. Built by
// scripts/build.js as analysis/worker.js, in the extension only.

import * as ort from 'onnxruntime-web/wasm';
import { fitInput, INPUT_SIZE, toDetections, toInput, type ClassName, type Detection } from './detections';

export interface AnalysisRequest {
  picture: ImageBitmap;
  classes: ClassName[];
  minConfidence: number;
}
export type AnalysisAnswer =
  | { type: 'ready' }
  | { type: 'detections'; detections: Detection[]; ms: number }
  | { type: 'error'; message: string };

const answer = (message: AnalysisAnswer): void => { (self as unknown as Worker).postMessage(message); };
const textOf = (error: unknown): string => String((error as Error)?.message ?? error);

// More threads need SharedArrayBuffer, which an extension page doesn't have.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: new URL('ort-wasm-simd-threaded.wasm', self.location.href).href };

const session = ort.InferenceSession.create(new URL('yolox_nano.onnx', self.location.href).href, { executionProviders: ['wasm'] });
session.then(() => answer({ type: 'ready' }), (error) => answer({ type: 'error', message: textOf(error) }));

const canvas = new OffscreenCanvas(INPUT_SIZE, INPUT_SIZE);
const context = canvas.getContext('2d', { willReadFrequently: true })!;

async function analyze({ picture, classes, minConfidence }: AnalysisRequest): Promise<AnalysisAnswer> {
  const model = await session;
  const started = performance.now();
  const { width, height } = fitInput(picture.width, picture.height);
  context.drawImage(picture, 0, 0, width, height);
  picture.close();
  const input = new ort.Tensor('float32', toInput(context.getImageData(0, 0, width, height).data, width, height), [1, 3, INPUT_SIZE, INPUT_SIZE]);
  const output = (await model.run({ [model.inputNames[0]]: input }))[model.outputNames[0]];
  const detections = toDetections(output.data as Float32Array, width, height, classes, minConfidence);
  output.dispose();
  return { type: 'detections', detections, ms: performance.now() - started };
}

self.onmessage = (event: MessageEvent<AnalysisRequest>) => {
  analyze(event.data).then(answer, (error) => answer({ type: 'error', message: textOf(error) }));
};
