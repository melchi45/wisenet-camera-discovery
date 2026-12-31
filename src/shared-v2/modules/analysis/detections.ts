// Video analysis (docs/video-analysis/): from a picture to the model's input, and
// from its output to boxes. DOM-free. The model is YOLOX, trained on COCO.

/** Picture and model input meet in the top left corner; the rest is grey. */
export const INPUT_SIZE = 416;
const PADDING = 114;
const STRIDES = [8, 16, 32];
const COCO_CLASSES = 80;
const VALUES = 5 + COCO_CLASSES;
/** Two boxes of one class that overlap more than this are one object. */
const MAX_OVERLAP = 0.45;
/** Whatever their class: a van is often found as a car and as a truck. */
const MAX_OVERLAP_ANY = 0.8;

/** COCO number of each class that is offered (SRS FR-2). */
export const CLASSES = {
  person: 0, bicycle: 1, car: 2, motorcycle: 3, bus: 5, truck: 7, cat: 15, dog: 16, backpack: 24, handbag: 26, suitcase: 28,
} as const;
export type ClassName = keyof typeof CLASSES;
export const CLASS_NAMES = Object.keys(CLASSES) as ClassName[];

/** Parts of the picture, 0 to 1. */
export interface Detection {
  className: ClassName;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Size of the picture within the model input. */
export function fitInput(width: number, height: number, size = INPUT_SIZE): { width: number; height: number } {
  const scale = Math.min(size / width, size / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** `rgba`: the picture, already at the size of fitInput(). The model wants
 *  blue, green, red, each as a plane of 0 to 255. */
export function toInput(rgba: Uint8ClampedArray, width: number, height: number, size = INPUT_SIZE): Float32Array {
  const plane = size * size;
  const input = new Float32Array(3 * plane).fill(PADDING);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = y * size + x;
      input[to] = rgba[from + 2];
      input[plane + to] = rgba[from + 1];
      input[2 * plane + to] = rgba[from];
    }
  }
  return input;
}

function overlap(a: Detection, b: Detection): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  const shared = width * height;
  return shared / (a.width * a.height + b.width * b.height - shared);
}

/** Every box that the model tells, often several of one object. `width` and `height`: as told by fitInput(). */
export function readBoxes(
  output: Float32Array, width: number, height: number, wanted: readonly ClassName[], minConfidence: number, size = INPUT_SIZE,
): Detection[] {
  const found: Detection[] = [];
  let at = 0;
  for (const stride of STRIDES) {
    const cells = size / stride;
    for (let row = 0; row < cells; row++) {
      for (let column = 0; column < cells; column++, at += VALUES) {
        const objectness = output[at + 4];
        if (!(objectness >= minConfidence)) continue; // also NaN
        let best: ClassName | null = null;
        let confidence = 0;
        for (const name of wanted) {
          const score = objectness * output[at + 5 + CLASSES[name]];
          if (score > confidence) [best, confidence] = [name, score];
        }
        if (best === null || confidence < minConfidence) continue;
        const centerX = (output[at] + column) * stride;
        const centerY = (output[at + 1] + row) * stride;
        const boxWidth = Math.exp(output[at + 2]) * stride;
        const boxHeight = Math.exp(output[at + 3]) * stride;
        const left = Math.max(0, (centerX - boxWidth / 2) / width);
        const top = Math.max(0, (centerY - boxHeight / 2) / height);
        const right = Math.min(1, (centerX + boxWidth / 2) / width);
        const bottom = Math.min(1, (centerY + boxHeight / 2) / height);
        if (right > left && bottom > top) {
          found.push({ className: best, confidence, x: left, y: top, width: right - left, height: bottom - top });
        }
      }
    }
  }
  return found;
}

/** One box for each object, best first. */
function keepBest(found: readonly Detection[], isSame: (kept: Detection, candidate: Detection) => boolean): Detection[] {
  const kept: Detection[] = [];
  for (const candidate of [...found].sort((a, b) => b.confidence - a.confidence)) {
    if (!kept.some((other) => isSame(other, candidate))) kept.push(candidate);
  }
  return kept;
}

const isTwice = (a: Detection, b: Detection): boolean => overlap(a, b) > (a.className === b.className ? MAX_OVERLAP : MAX_OVERLAP_ANY);

export function toDetections(
  output: Float32Array, width: number, height: number, wanted: readonly ClassName[], minConfidence: number, size = INPUT_SIZE,
): Detection[] {
  return keepBest(readBoxes(output, width, height, wanted, minConfidence, size), isTwice);
}

/** A part of the picture, 0 to 1. */
export interface Part { x: number; y: number; width: number; height: number }

/** Of its size, that a part shares with the next one: a person at a border is whole in one of them. */
const SHARED = 0.2;
/** A box this near to the border of a part is cut. */
const EDGE = 0.005;
/** Most of the smaller box within the larger one: a piece of the same object. */
const MAX_INSIDE = 0.75;

export function partsOf(columns: number, rows: number): Part[] {
  if (columns * rows <= 1) return [];
  const [width, height] = [columns, rows].map((count) => 1 / (count - (count - 1) * SHARED));
  return Array.from({ length: columns * rows }, (_, i) => ({ x: (i % columns) * width * (1 - SHARED), y: Math.floor(i / columns) * height * (1 - SHARED), width, height }));
}

const isVehicle = ({ className }: Detection): boolean => className === 'car' || className === 'truck' || className === 'bus';

function isPiece(a: Detection, b: Detection): boolean {
  if (a.className !== b.className && !(isVehicle(a) && isVehicle(b))) return false;
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 && width * height > MAX_INSIDE * Math.min(a.width * a.height, b.width * b.height);
}

/** `whole`: found in the whole picture; the others in their part, whose size is 1. */
export function mergeParts(whole: readonly Detection[], parts: readonly { part: Part; found: readonly Detection[] }[]): Detection[] {
  const all = [...whole];
  for (const { part, found } of parts) {
    for (const box of found) {
      // What a border cuts is whole in the next part, or in the whole picture when it is large.
      if ((part.x > 0 && box.x < EDGE) || (part.y > 0 && box.y < EDGE)
        || (part.x + part.width < 1 - EDGE && box.x + box.width > 1 - EDGE) || (part.y + part.height < 1 - EDGE && box.y + box.height > 1 - EDGE)) continue;
      all.push({ ...box, x: part.x + box.x * part.width, y: part.y + box.y * part.height, width: box.width * part.width, height: box.height * part.height });
    }
  }
  return keepBest(all, (a, b) => isTwice(a, b) || isPiece(a, b));
}

export function countByClass(detections: readonly Detection[]): [ClassName, number][] {
  return CLASS_NAMES.map((name): [ClassName, number] => [name, detections.filter(({ className }) => className === name).length])
    .filter(([, count]) => count > 0);
}
