// Video analysis: which parts of the picture have changed since the model looked
// at them (docs/video-analysis/ FR-9). What stands still is not looked at again,
// so a camera with little going on costs little. DOM-free.

/** Pixels of the model's input for one value: small enough for a person far away, large enough for the noise of a video. */
const BLOCK = 8;
/** Of 255: more than the noise, less than a person in front of a wall. */
const MIN_CHANGE = 7;
/** Looked at again after this long, whatever changed. */
const MAX_AGE_MS = 5000;

/** The brightness of each block. `rgba`: a picture of `width` × `height`. */
export function brightnessOf(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const columns = Math.ceil(width / BLOCK);
  const sums = new Float32Array(columns * Math.ceil(height / BLOCK));
  const counts = new Float32Array(sums.length);
  // Every other pixel of every other line is enough.
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const from = (y * width + x) * 4;
      const to = Math.floor(y / BLOCK) * columns + Math.floor(x / BLOCK);
      sums[to] += rgba[from] * 0.3 + rgba[from + 1] * 0.59 + rgba[from + 2] * 0.11;
      counts[to] += 1;
    }
  }
  return sums.map((sum, i) => sum / counts[i]);
}

interface Kept<T> { brightness: Float32Array; at: number; result: T }

/** What the model said of each part of one camera's picture. */
export class StillParts<T> {
  private kept: (Kept<T> | undefined)[] = [];
  private settings = '';

  /** `settings`: everything else that the results depend on. Another one forgets them. */
  use(settings: string): void {
    if (settings !== this.settings) this.kept = [];
    this.settings = settings;
  }

  /** The kept result when the part looks as it did then. Compared with the picture that the model saw, so that a slow change adds up. */
  resultOf(part: number, brightness: Float32Array, now: number): T | null {
    const kept = this.kept[part];
    if (kept === undefined || now - kept.at > MAX_AGE_MS || kept.brightness.length !== brightness.length) return null;
    return brightness.every((value, i) => Math.abs(value - kept.brightness[i]) < MIN_CHANGE) ? kept.result : null;
  }

  keep(part: number, brightness: Float32Array, now: number, result: T): void {
    this.kept[part] = { brightness, at: now, result };
  }
}
