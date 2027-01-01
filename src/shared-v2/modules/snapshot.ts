// A device's picture, made small for the installation report -- SRS FR-2.15
// (ROADMAP F15) -- and to look for problems in it -- FR-2.30 (F45).

import { PICTURE_WIDTH, type Gray } from './pictureCheck';

const MAX_WIDTH = 480;

/** Null when the bytes are no picture. */
async function bitmapOf(base64: string): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))]));
  } catch {
    return null;
  }
}

function draw(bitmap: ImageBitmap, width: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(bitmap.height * width / bitmap.width));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

/** Undefined when the bytes are no picture. Drawn again rather than passed
 *  on: a 4K picture per device would make the report hundreds of MB. */
export async function shrinkPicture(base64: string): Promise<string | undefined> {
  const bitmap = await bitmapOf(base64);
  if (bitmap === null) return undefined;
  const { canvas } = draw(bitmap, Math.min(MAX_WIDTH, bitmap.width));
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}

/** For FR-2.30: a small picture to show, and the brightness of its pixels. */
export async function readPicture(base64: string): Promise<{ small: string; gray: Gray } | undefined> {
  const bitmap = await bitmapOf(base64);
  if (bitmap === null) return undefined;
  const { canvas, context } = draw(bitmap, PICTURE_WIDTH);
  bitmap.close();
  const { width, height } = canvas;
  const pixels = context.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2]);
  return { small: canvas.toDataURL('image/jpeg', 0.7), gray: { width, height, data } };
}
