// A device's picture, made small for the installation report -- SRS FR-2.15
// (ROADMAP F15).

const MAX_WIDTH = 480;

/** Undefined when the bytes are no picture. Drawn again rather than passed
 *  on: a 4K picture per device would make the report hundreds of MB. */
export async function shrinkPicture(base64: string): Promise<string | undefined> {
  let bitmap: ImageBitmap;
  try {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    bitmap = await createImageBitmap(new Blob([bytes]));
  } catch {
    return undefined;
  }
  const scale = Math.min(1, MAX_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d')!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}
