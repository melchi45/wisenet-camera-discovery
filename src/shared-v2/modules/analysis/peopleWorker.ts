// Video analysis: runs the model that compares people (FR-10), away from the
// page's own thread. Built by scripts/build.js as analysis/people.js, in the
// extension only. On the processor: one person at a time is enough.

import * as ort from 'onnxruntime-web/wasm';
import { MODELS, openModel } from './models';

/** What the model takes. */
export const PERSON_WIDTH = 128;
export const PERSON_HEIGHT = 256;

export type PeopleAnswer = { type: 'vector'; vector: Float32Array; ms: number } | { type: 'error'; message: string };

// Of the pictures that it was trained with: red, green, blue.
const MEAN = [0.485, 0.456, 0.406];
const DEVIATION = [0.229, 0.224, 0.225];

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: new URL('ort-wasm-simd-threaded.wasm', self.location.href).href };

const session = (async () => {
  const model = await openModel('people');
  if (model === null) throw new Error(`${MODELS.people.file} is missing`);
  return ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
})();

const context = new OffscreenCanvas(PERSON_WIDTH, PERSON_HEIGHT).getContext('2d', { willReadFrequently: true })!;

async function vectorOf(picture: ImageBitmap): Promise<PeopleAnswer> {
  const model = await session;
  const started = performance.now();
  context.drawImage(picture, 0, 0, PERSON_WIDTH, PERSON_HEIGHT);
  picture.close();
  const { data } = context.getImageData(0, 0, PERSON_WIDTH, PERSON_HEIGHT);
  const plane = PERSON_WIDTH * PERSON_HEIGHT;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    for (let color = 0; color < 3; color++) input[color * plane + i] = (data[i * 4 + color] / 255 - MEAN[color]) / DEVIATION[color];
  }
  const output = (await model.run({ [model.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, PERSON_HEIGHT, PERSON_WIDTH]) }))[model.outputNames[0]];
  const values = output.data as Float32Array;
  const length = Math.hypot(...values) || 1;
  const vector = Float32Array.from(values, (value) => value / length);
  output.dispose();
  return { type: 'vector', vector, ms: performance.now() - started };
}

const answer = (message: PeopleAnswer): void => { (self as unknown as Worker).postMessage(message); };
const fail = (error: unknown): void => answer({ type: 'error', message: String((error as Error)?.message ?? error) });
session.catch(fail);
self.onmessage = ({ data }: MessageEvent<ImageBitmap>) => { vectorOf(data).then(answer, fail); };
