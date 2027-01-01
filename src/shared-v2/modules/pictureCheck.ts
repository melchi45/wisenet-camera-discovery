// What is wrong with the picture of a camera -- SRS FR-2.30 (ROADMAP F45). DOM-free.
//
// "Turned" is told by the directions of the edges, compared with a reference that the user accepted: they
// stay the same in the dark, in gray and with people in front, and are others as soon as the view moves.
// The thresholds were found with real street pictures, see docs/window-ui/DESIGN.md.

export type PictureProblem = 'dark' | 'uniform' | 'blurred' | 'frozen' | 'moved';

/** Brightness of the pixels, 0 to 255, row by row. */
export interface Gray { width: number; height: number; data: Uint8Array }

/** The picture is given with this width; the edges are looked at in an outline of a quarter of it. */
export const PICTURE_WIDTH = 320;
const OUTLINE_STEP = 4;

export interface PictureFeatures {
  /** Of the outline. */
  width: number;
  height: number;
  /** One byte per cell: direction (upper 4 bits) and strength (lower 4 bits) of the edge. */
  edges: Uint8Array;
  sharpness: number;
  brightness: number;
  /** Part of the picture that looks like nothing, 0 to 1. */
  flat: number;
  gray: Gray;
}

/** What is kept of a picture that was accepted. The outline shows coarse edges and no faces or letters. */
export interface PictureReference { width: number; height: number; edges: Uint8Array; sharpness: number; at: number }

const FLAT_DIFFERENCE = 6;
/** The rest can be the time that the camera writes into the picture. */
const MIN_FLAT = 0.93;
const DARK = 20;
const MAX_BLUR_RATIO = 0.35;
const MIN_SHARPNESS = 0.07;
/** In the dark the noise counts as sharp, and the contrast is too small to tell. */
const MIN_BRIGHTNESS_TO_JUDGE = 40;
const MIN_LIKENESS = 0.35;
/** In cells of the outline: shaking in the wind is no other view. */
const MAX_SHIFT = 2;

function outlineOf({ width, height, data }: Gray): { width: number; height: number; cells: Float32Array } {
  const [w, h] = [Math.floor(width / OUTLINE_STEP), Math.floor(height / OUTLINE_STEP)];
  const cells = new Float32Array(w * h);
  for (let y = 0; y < h * OUTLINE_STEP; y++) for (let x = 0; x < w * OUTLINE_STEP; x++) cells[Math.floor(y / OUTLINE_STEP) * w + Math.floor(x / OUTLINE_STEP)] += data[y * width + x];
  return { width: w, height: h, cells: cells.map((sum) => sum / OUTLINE_STEP ** 2) };
}

function sharpnessOf({ width, height, data }: Gray): number {
  let [detail, sum, squares] = [0, 0, 0];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      detail += Math.abs(4 * data[i] - data[i - 1] - data[i + 1] - data[i - width] - data[i + width]);
      sum += data[i];
      squares += data[i] ** 2;
    }
  }
  const count = Math.max(1, (width - 2) * (height - 2));
  return detail / count / Math.max(1, Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2)));
}

export function featuresOf(gray: Gray): PictureFeatures {
  const { width, height, cells } = outlineOf(gray);
  const edges = new Uint8Array(cells.length);
  const strengths = new Float32Array(cells.length);
  const angles = new Float32Array(cells.length);
  let strongest = 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const gx = x > 0 && x < width - 1 ? cells[i + 1] - cells[i - 1] : 0;
      const gy = y > 0 && y < height - 1 ? cells[i + width] - cells[i - width] : 0;
      strengths[i] = Math.sqrt(Math.hypot(gx, gy));
      strongest = Math.max(strongest, strengths[i]);
      // Without its sign: at night what was bright can be dark.
      angles[i] = ((Math.atan2(gy, gx) + Math.PI * 2) % Math.PI) / Math.PI;
    }
  }
  for (let i = 0; i < edges.length; i++) edges[i] = (Math.floor(angles[i] * 16) & 15) << 4 | Math.round(strengths[i] / strongest * 15);
  const middle = cells.slice().sort()[cells.length >> 1] ?? 0;
  return {
    width, height, edges, sharpness: sharpnessOf(gray), gray,
    brightness: cells.reduce((sum, value) => sum + value, 0) / Math.max(1, cells.length),
    flat: cells.filter((value) => Math.abs(value - middle) < FLAT_DIFFERENCE).length / Math.max(1, cells.length),
  };
}

const COS = Float32Array.from({ length: 16 }, (_, i) => Math.cos(2 * Math.PI * i / 16));
type Outline = Pick<PictureFeatures, 'width' | 'height' | 'edges'>;

/** 1: the same edges, 0: nothing in common. At the best place within `MAX_SHIFT`. */
export function likenessOf(a: Outline, b: Outline): number {
  if (a.width !== b.width || a.height !== b.height) return 0; // another shape of the picture
  const { width, height } = a;
  let best = 0;
  for (let dy = -MAX_SHIFT; dy <= MAX_SHIFT; dy++) {
    for (let dx = -MAX_SHIFT; dx <= MAX_SHIFT; dx++) {
      let [same, ofA, ofB] = [0, 0, 0];
      for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y++) {
        for (let x = Math.max(0, -dx); x < Math.min(width, width - dx); x++) {
          const [one, other] = [a.edges[y * width + x], b.edges[(y + dy) * width + x + dx]];
          const [strength, otherStrength] = [one & 15, other & 15];
          same += strength * otherStrength * COS[((one >> 4) - (other >> 4)) & 15];
          ofA += strength ** 2;
          ofB += otherStrength ** 2;
        }
      }
      best = Math.max(best, same / Math.max(1, Math.sqrt(ofA * ofB)));
    }
  }
  return best;
}

const isSame = (a: Gray, b: Gray): boolean => a.data.length === b.data.length && a.data.every((value, i) => value === b.data[i]);

/** `before`: the picture of an earlier round. Of one that shows nothing, only that is told. */
export function pictureProblems(now: PictureFeatures, reference: PictureReference | null, before: PictureFeatures | null): PictureProblem[] {
  if (now.flat >= MIN_FLAT) return [now.brightness < DARK ? 'dark' : 'uniform'];
  const problems: PictureProblem[] = [];
  // Noise makes two pictures of the same scene differ, so equal ones are one.
  if (before !== null && isSame(now.gray, before.gray)) problems.push('frozen');
  const isBlurred = now.brightness >= MIN_BRIGHTNESS_TO_JUDGE && now.sharpness < (reference === null ? MIN_SHARPNESS : reference.sharpness * MAX_BLUR_RATIO);
  if (isBlurred) problems.push('blurred');
  // A very blurred one has other edges too.
  else if (reference !== null && likenessOf(reference, now) < MIN_LIKENESS) problems.push('moved');
  return problems;
}

export const referenceOf = ({ width, height, edges, sharpness }: PictureFeatures, at: number): PictureReference => ({ width, height, edges, sharpness, at });

const KEY = 'wisenet-picture-references';
const MAX_REFERENCES = 500;
const MAX_CELLS = 20_000;

export function readReferences(raw: string | null): Map<string, PictureReference> {
  const found = new Map<string, PictureReference>();
  try {
    for (const [mac, one] of Object.entries<any>(JSON.parse(raw ?? '{}'))) {
      const edges = Uint8Array.from(atob(String(one.edges)), (char) => char.charCodeAt(0));
      const isGood = [one.width, one.height, one.sharpness, one.at].every(Number.isFinite) && edges.length === one.width * one.height && edges.length <= MAX_CELLS;
      if (isGood) found.set(mac, { width: one.width, height: one.height, sharpness: one.sharpness, at: one.at, edges });
    }
  } catch { /* as if nothing was kept, or what was read before */ }
  return found;
}

export const writeReferences = (references: ReadonlyMap<string, PictureReference>): string => JSON.stringify(Object.fromEntries(
  [...references].sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_REFERENCES).map(([mac, one]) => [mac, { ...one, edges: btoa(String.fromCharCode(...one.edges)) }])));

export function keptReferences(): Map<string, PictureReference> {
  try {
    return readReferences(localStorage.getItem(KEY));
  } catch {
    return new Map();
  }
}

/** False when the browser has no room for it. */
export function keepReferences(references: ReadonlyMap<string, PictureReference>): boolean {
  try {
    localStorage.setItem(KEY, writeReferences(references));
    return true;
  } catch {
    return false;
  }
}
