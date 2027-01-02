// Makes an MP4 file of the pictures of a time-lapse (docs/time-lapse/), with WebCodecs.

import { drawMark, PictureEncoder } from '../recording/pictureEncoder';
import { Recorder, type Storage } from '../recording/recorder';
import { newInit } from '../recording/videoCodec';
import type { Picture } from './pictures';

const TIMESCALE = 90_000;

/** `textOf`: written into the picture; '' for nothing. */
export interface VideoOptions { perSecond: number; textOf(picture: Picture): string }

/** The size is that of the first picture; others are fitted into it. `skipped`: could not be read. Aborted, it ends with what there is. */
export async function saveVideo(pictures: readonly Picture[], load: (picture: Picture) => Promise<Blob>, storage: Storage, name: string, { perSecond, textOf }: VideoOptions, signal: AbortSignal, onProgress: (part: number) => void): Promise<{ recorder: Recorder; skipped: number }> {
  const recorder = new Recorder(storage, { format: 'mp4', withAudio: false, minutesPerFile: Infinity, nameOf: () => name }, () => {});
  const read = (i: number): Promise<ImageBitmap | null> => (i < pictures.length ? load(pictures[i]).then((blob) => createImageBitmap(blob)).catch(() => null) : Promise.resolve(null));
  let encoder: PictureEncoder | null = null;
  let count = 0;
  let skipped = 0;
  let next = read(0);
  try {
    for (const [i, picture] of pictures.entries()) {
      const image = await next;
      if (signal.aborted || recorder.failure !== null) {
        image?.close();
        next = Promise.resolve(null);
        break;
      }
      next = read(i + 1);
      if (image === null) {
        skipped++;
        continue;
      }
      try {
        if (encoder === null) {
          encoder = new PictureEncoder(image.width, image.height, recorder, TIMESCALE, (config) => newInit(config, TIMESCALE));
          await encoder.start();
        }
        const { width, height } = encoder.canvas;
        const context = encoder.canvas.getContext('2d')!;
        const scale = Math.min(width / image.width, height / image.height);
        context.fillStyle = '#000';
        context.fillRect(0, 0, width, height);
        context.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2, image.width * scale, image.height * scale);
        const text = textOf(picture);
        if (text !== '') drawMark(context, text, height);
      } finally {
        image.close();
      }
      await encoder.add(count++ / perSecond);
      onProgress((i + 1) / pictures.length);
    }
    if (recorder.failure === null) await encoder?.finish(1 / perSecond);
  } finally {
    encoder?.close();
    await recorder.stop();
    (await next)?.close();
  }
  return { recorder, skipped };
}
