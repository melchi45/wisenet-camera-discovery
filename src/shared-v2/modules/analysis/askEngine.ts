// Video analysis of single pictures, one after the other (docs/video-analysis/ FR-11,
// docs/recording/ FR-14): asks, and waits for the answer.

import { startEngine } from './analysisEngine';
import type { AnalysisSettings } from './analysisSettings';
import type { ClassName, Detection } from './detections';

export interface Answer { found: Detection[]; weak: Detection[] }

export interface Asker {
  /** `picture` is asked for again when the graphics card failed and the processor goes on. Null when that failed twice. */
  detect(picture: () => Promise<ImageBitmap>, camera: string, classes: ClassName[], minConfidence: number): Promise<Answer | null>;
  stop(): void;
}

/** Rejects when the model can't be loaded. */
export async function askEngine(settings: AnalysisSettings): Promise<Asker> {
  let isReady = (): void => {};
  let answer = (_: Answer | null): void => {};
  let fail = (_: Error): void => {};
  const ready = new Promise<void>((resolve, reject) => { isReady = resolve; fail = reject; });
  let failure: Error | null = null;
  const engine = startEngine(settings, {
    onReady: () => { isReady(); answer(null); },
    onDetections: (found, weak) => answer({ found, weak }),
    onError: (reason) => { failure = new Error(reason); fail(failure); answer(null); },
  });
  await ready;
  return {
    async detect(picture, camera, classes, minConfidence) {
      for (let tries = 0; tries < 2; tries++) {
        const taken = await picture();
        if (failure !== null) throw failure;
        const told = await new Promise<Answer | null>((resolve) => {
          answer = resolve;
          engine.analyze(taken, camera, classes, minConfidence);
        });
        if (failure !== null) throw failure;
        if (told !== null) return told;
      }
      return null;
    },
    stop: () => engine.stop(),
  };
}
