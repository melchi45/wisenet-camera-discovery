// Video analysis: settings and pace. DOM-free.

import { CLASS_NAMES, type ClassName } from './detections';

export const SETTINGS_KEY = 'wisenet-analysis';
export const CONFIDENCES = [0.3, 0.5, 0.7];

export interface AnalysisSettings {
  classes: ClassName[];
  minConfidence: number;
  boxes: boolean;
}

const DEFAULTS: AnalysisSettings = { classes: ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'], minConfidence: 0.5, boxes: true };

/** What doesn't fit is replaced by the default. */
export function parseSettings(stored: string | null): AnalysisSettings {
  let told: any = null;
  try { told = JSON.parse(stored ?? 'null'); } catch { /* damaged */ }
  return {
    classes: Array.isArray(told?.classes) ? CLASS_NAMES.filter((name) => told.classes.includes(name)) : [...DEFAULTS.classes],
    minConfidence: CONFIDENCES.includes(told?.minConfidence) ? told.minConfidence : DEFAULTS.minConfidence,
    boxes: typeof told?.boxes === 'boolean' ? told.boxes : DEFAULTS.boxes,
  };
}

/** At most 5 pictures a second. */
const MIN_PERIOD_MS = 200;
/** The model works at most half of the time, so that the video has the rest. */
export function waitAfter(ms: number): number {
  return Math.max(MIN_PERIOD_MS - ms, ms);
}
