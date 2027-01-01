// Video analysis of a recording (docs/video-analysis/ FR-11): looks at one picture of each
// second, faster or slower than it plays, and gives what the search keeps.

import { startEngine } from './analysisEngine';
import type { AnalysisSettings } from './analysisSettings';
import type { Detection } from './detections';
import { classesToFind, RuleWatch, type Rule } from './rules';
import { SeenLog, type Seen } from './seenLog';
import { seenIn, Tracker } from './tracker';

const STEP_S = 1;
const SEEK_MS = 20_000;

/** The place of a <video>; rejects when it can't be reached. */
function seek(video: HTMLVideoElement, second: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const end = (act: () => void) => (): void => {
      window.clearTimeout(timer);
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', failed);
      act();
    };
    const done = end(resolve);
    const failed = end(() => reject(new Error(video.error?.message || 'video')));
    const timer = window.setTimeout(end(() => reject(new Error(`no picture at ${Math.round(second)} s`))), SEEK_MS);
    video.addEventListener('seeked', done);
    video.addEventListener('error', failed);
    video.currentTime = second;
  });
}

/** `video`: with its metadata. `start`: the PC's time of its first picture. Returns what it saw until it was done or `signal` was
 *  aborted, and up to which second. */
export async function analyzeRecording(video: HTMLVideoElement, camera: string, start: number, settings: AnalysisSettings, rules: readonly Rule[], signal: AbortSignal, onProgress: (part: number) => void): Promise<{ seen: Seen[]; seconds: number }> {
  const found = new Map<string, Seen>();
  const keep = (entries: readonly Seen[]): void => entries.forEach((entry) => found.set(entry.id, entry));
  const [log, tracker, watch] = [new SeenLog(), new Tracker(), new RuleWatch(rules)];
  const classes = classesToFind(settings.classes, rules);
  type Answer = { found: Detection[]; weak: Detection[] } | null;
  let isReady = (): void => {};
  let answer = (_: Answer): void => {};
  let fail = (_: Error): void => {};
  const ready = new Promise<void>((resolve, reject) => { isReady = resolve; fail = reject; });
  ready.catch(() => {}); // told below
  let failure: Error | null = null;
  const engine = startEngine(settings, {
    // Also after a change to the processor, which lost the picture.
    onReady: () => { isReady(); answer(null); },
    onDetections: (detections, weak) => answer({ found: detections, weak }),
    onError: (reason) => { failure = new Error(reason); fail(failure); answer(null); },
  });
  let second = 0;
  try {
    await ready;
    for (; second < video.duration && !signal.aborted; second += STEP_S) {
      await seek(video, second);
      let told: Answer = null;
      for (let tries = 0; told === null && tries < 2; tries++) {
        const picture = await createImageBitmap(video);
        told = await new Promise<Answer>((resolve) => {
          answer = resolve;
          engine.analyze(picture, camera, classes, settings.minConfidence);
        });
        if (failure !== null) throw failure;
      }
      if (told === null) continue;
      const at = start + second * 1000;
      const tracks = tracker.update(told.found, second, undefined, told.weak);
      keep(log.note(camera, seenIn(tracks).map(({ className }) => className), at));
      for (const { rule, detection } of watch.update(tracks, second, settings.classes)) log.rule(camera, detection.className, rule.name);
      onProgress(Math.min(1, (second + STEP_S) / video.duration));
    }
  } finally {
    engine.stop();
  }
  const seconds = Math.min(second, video.duration);
  keep(log.flush(start + seconds * 1000));
  return { seen: [...found.values()], seconds };
}
