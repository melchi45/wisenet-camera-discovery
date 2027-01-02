// Video analysis: settings and pace. DOM-free.

import { CLASS_NAMES, INPUT_SIZE, type ClassName } from './detections';
import { MODEL_NAMES, type ModelName } from './models';

export const SETTINGS_KEY = 'wisenet-analysis';
export const CONFIDENCES = [0.3, 0.5, 0.7];

/** What computes. `auto`: the graphics card when there is one. */
export const DEVICES = ['auto', 'gpu', 'cpu'] as const;
export type Device = (typeof DEVICES)[number];
/** In how many parts a picture is looked at, besides as a whole; `auto`: as many as the PC can do. */
export const DETAILS = ['auto', 'whole', '2x2', '3x2'] as const;
export type Detail = (typeof DETAILS)[number];

/** 0: nothing is kept. */
export const KEEP_DAYS = [0, 7, 30, 90] as const;

export interface AnalysisSettings {
  classes: ClassName[];
  minConfidence: number;
  boxes: boolean;
  model: ModelName;
  device: Device;
  detail: Detail;
  /** FR-10: who looks alike on other cameras. */
  people: boolean;
  /** FR-11: for how many days it is kept when something was seen; 0 for not. */
  keepDays: number;
  /** FR-12: tell when an hour has more or fewer people or vehicles than usual. */
  unusual: boolean;
}

const DEFAULTS: AnalysisSettings = { classes: ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'], minConfidence: 0.5, boxes: true, model: 'nano', device: 'auto', detail: 'auto', people: false, keepDays: 0, unusual: false };

/** What doesn't fit is replaced by the default. */
export function parseSettings(stored: string | null): AnalysisSettings {
  let told: any = null;
  try { told = JSON.parse(stored ?? 'null'); } catch { /* damaged */ }
  return {
    classes: Array.isArray(told?.classes) ? CLASS_NAMES.filter((name) => told.classes.includes(name)) : [...DEFAULTS.classes],
    minConfidence: CONFIDENCES.includes(told?.minConfidence) ? told.minConfidence : DEFAULTS.minConfidence,
    boxes: typeof told?.boxes === 'boolean' ? told.boxes : DEFAULTS.boxes,
    model: MODEL_NAMES.includes(told?.model) ? told.model : DEFAULTS.model,
    device: DEVICES.includes(told?.device) ? told.device : DEFAULTS.device,
    detail: DETAILS.includes(told?.detail) ? told.detail : DEFAULTS.detail,
    people: told?.people === true,
    keepDays: (KEEP_DAYS as readonly number[]).includes(told?.keepDays) ? told.keepDays : DEFAULTS.keepDays,
    unusual: told?.unusual === true,
  };
}

/** At most 5 pictures a second. */
const MIN_PERIOD_MS = 200;
/** With a graphics card: 10. */
const MIN_PERIOD_GPU_MS = 100;
/** The model works at most half of the time, so that the video has the rest. */
export function waitAfter(ms: number, isGpu = false): number {
  return Math.max((isGpu ? MIN_PERIOD_GPU_MS : MIN_PERIOD_MS) - ms, ms);
}

export interface Grid { columns: number; rows: number }

const WHOLE: Grid = { columns: 1, rows: 1 };
/** How often the model works for one picture: each part, and the whole for what is large. */
export const runsOf = ({ columns, rows }: Grid): number => (columns * rows > 1 ? columns * rows + 1 : 1);
/** At most this long for one picture, for all cameras of a view together. */
const BUDGET_MS = 200;

/** `perRun`: ms that the model needed last, 0 when it is not known yet. `before`: the last grid, kept near the limit. */
export function gridFor(detail: Detail, width: number, height: number, perRun: number, cameras = 1, before: Grid = WHOLE, size = INPUT_SIZE): Grid {
  const [two, three]: Grid[] = [{ columns: 2, rows: 2 }, width >= height ? { columns: 3, rows: 2 } : { columns: 2, rows: 3 }];
  if (detail === 'whole') return WHOLE;
  if (detail !== 'auto') return detail === '2x2' ? two : three;
  const shrunk = Math.max(width, height) / size;
  if (perRun === 0 || shrunk < 1.2) return WHOLE; // a small picture has nothing more to show
  const fits = (grid: Grid): boolean => {
    const isBefore = grid.columns === before.columns && grid.rows === before.rows;
    return runsOf(grid) * perRun * cameras <= BUDGET_MS * (isBefore ? 1.3 : 1);
  };
  if (shrunk >= 2.2 && fits(three)) return three;
  return fits(two) ? two : WHOLE;
}
