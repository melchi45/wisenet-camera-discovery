// Video analysis: what computes -- the model, the processor or the graphics card,
// and in how many parts a picture is looked at (docs/video-analysis/ FR-8, FR-9).
// For the Tools tab and for the multi-camera view, each with a worker of its own.

import { t } from '../../../component/i18n/i18n';
import { gridFor, runsOf, waitAfter, type AnalysisSettings, type Grid } from './analysisSettings';
import type { AnalysisAnswer, AnalysisRequest } from './analysisWorker';
import type { ClassName, Detection } from './detections';
import { hasModel, MODELS, type ModelName } from './models';

export interface EngineEvents {
  /** Ready for a picture. Also after a change from the graphics card to the processor, which loses the last one. */
  onReady(): void;
  /** `weak`: less sure than asked for, only good to go on with an object that is known. */
  onDetections(detections: Detection[], weak: Detection[]): void;
  /** It has ended. */
  onError(reason: string): void;
}

export interface AnalysisEngine {
  analyze(picture: ImageBitmap, camera: string, classes: ClassName[], minConfidence: number, cameras?: number): void;
  /** Ms until the next picture. */
  wait(): number;
  stop(): void;
}

/** The graphics card's name as far as the browser tells it; null without one. */
async function findGpu(device: AnalysisSettings['device']): Promise<string | null> {
  if (device === 'cpu') return null;
  try {
    const adapter = await (navigator as any).gpu?.requestAdapter({ powerPreference: 'high-performance' });
    // One made of software is slower than the processor's own way.
    if (!adapter || (device === 'auto' && (adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter))) return null;
    return [adapter.info?.vendor, adapter.info?.description || adapter.info?.architecture].filter(Boolean).join(' ');
  } catch {
    return null;
  }
}

/** So much of the work is always expected: something can begin to move. */
const MIN_SHARE = 0.4;
/** Of the lowest confidence. */
const WEAK = 0.6;

let shown = (): string => '';
/** What computes now, or did last; for the Tools tab and the settings. */
export const engineText = (): string => shown();

export function startEngine({ model: chosen, device, detail }: AnalysisSettings, events: EngineEvents): AnalysisEngine {
  let worker: Worker | null = null;
  let isStopped = false;
  let gpu: string | null = null;
  let gpuProblem = '';
  let model: ModelName = chosen;
  let grid: Grid = { columns: 1, rows: 1 };
  let ms = 0;
  let perRun = 0;
  /** The part of the work that is really done, as what stands still is left out. */
  let share = 1;
  let minimum = 0;
  shown = () => '';

  const describe = (): void => {
    const [used, name, { columns, rows }, time] = [gpu, model, grid, Math.round(ms)];
    shown = () => [
      used === null ? t('analysis.cpu') : `${t('analysis.gpu')}${used === '' ? '' : ` (${used})`}`,
      t(`analysis.model.${name}`), columns * rows > 1 ? `${columns}×${rows}` : t('analysis.whole'), `${time} ms`,
      name === chosen ? '' : t('analysis.modelMissing'),
      gpuProblem === '' ? '' : t('analysis.gpuFailed', { reason: gpuProblem }),
      device === 'gpu' && used === null && gpuProblem === '' ? t('analysis.noGpu') : '',
    ].filter((part) => part !== '').join(' · ');
  };

  const launch = (): void => {
    const isGpu = gpu !== null;
    const own = new Worker(`analysis/worker${isGpu ? '-gpu' : ''}.js${model === 'nano' ? '' : `?model=${model}`}`);
    worker = own;
    ms = perRun = 0;
    share = 1;
    const fail = (reason: string): void => {
      if (worker !== own) return;
      own.terminate();
      worker = null;
      if (!isGpu) {
        events.onError(reason);
        return;
      }
      gpu = null;
      gpuProblem = reason.slice(0, 120);
      launch();
    };
    own.onerror = (event) => fail(event.message || 'worker');
    own.onmessage = ({ data }: MessageEvent<AnalysisAnswer>) => {
      if (worker !== own) return;
      if (data.type === 'error') fail(data.message);
      else if (data.type === 'ready') events.onReady();
      else {
        ms = data.ms;
        const runs = data.runs ?? runsOf(grid);
        if (runs > 0) perRun = perRun === 0 ? ms / runs : perRun * 0.8 + (ms / runs) * 0.2;
        share = share * 0.8 + (runs / runsOf(grid)) * 0.2;
        describe();
        events.onDetections(data.detections.filter(({ confidence }) => confidence >= minimum), data.detections.filter(({ confidence }) => confidence < minimum));
      }
    };
  };

  void Promise.all([findGpu(device), hasModel(chosen)]).then(([found, isHere]) => {
    if (isStopped) return;
    gpu = found;
    if (!isHere) model = 'nano';
    launch();
  });

  return {
    analyze(picture, camera, classes, minConfidence, cameras = 1) {
      minimum = minConfidence;
      grid = gridFor(detail, picture.width, picture.height, perRun * Math.max(MIN_SHARE, share), cameras, grid, MODELS[model].inputSize);
      const request: AnalysisRequest = { picture, camera, classes, minConfidence: minConfidence * WEAK, ...grid };
      worker?.postMessage(request, [picture]);
    },
    wait: () => waitAfter(ms, gpu !== null),
    stop() {
      isStopped = true;
      worker?.terminate();
      worker = null;
    },
  };
}
