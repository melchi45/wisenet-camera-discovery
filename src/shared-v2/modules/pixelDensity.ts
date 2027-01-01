// Pixel density -- SRS FR-6.17 (ROADMAP F54). DOM-free: how many pixels a meter has in the picture, and what
// that is enough for. pixelDensityControl.ts lets the user mark something of a known length.

/** IEC 62676-4:2025, in pixels per meter. It replaced the four levels of 2014 (25, 62.5, 125, 250). */
export const DENSITY_LEVELS = [
  { name: 'overview', needed: 20 }, { name: 'outline', needed: 40 }, { name: 'discern', needed: 80 }, { name: 'perceive', needed: 125 },
  { name: 'characterize', needed: 250 }, { name: 'validate', needed: 500 }, { name: 'scrutinize', needed: 1500 },
] as const;

/** In meters. */
export const KNOWN_LENGTHS = { door: 0.9, person: 1.7, car: 1.8 } as const;
export const MIN_LENGTH = 0.05;
export const MAX_LENGTH = 50;
/** Each click can be a pixel or two off. */
const MIN_PIXELS = 15;

interface Point { x: number; y: number }

/** `text` with a point or a comma; null when it is no usable length. */
export function parseLength(text: string): number | null {
  if (!/^\s*\d+([.,]\d+)?\s*$/.test(text)) return null;
  const length = Number(text.replace(',', '.'));
  return length >= MIN_LENGTH && length <= MAX_LENGTH ? length : null;
}

/** Pixels per meter; `from` and `to` in parts of the picture. Null when the line is too short to tell. */
export function pixelDensity(from: Point, to: Point, width: number, height: number, length: number): number | null {
  const pixels = Math.hypot((to.x - from.x) * width, (to.y - from.y) * height);
  return pixels < MIN_PIXELS ? null : pixels / length;
}
