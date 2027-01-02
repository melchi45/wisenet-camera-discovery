// A copy of a part of a recording in which people are hidden (docs/recording/ FR-14):
// decodes it, looks for people, and encodes it again with WebCodecs.

import type { AnalysisSettings } from '../analysis/analysisSettings';
import { askEngine } from '../analysis/askEngine';
import type { ClassName } from '../analysis/detections';
import { FoundAreas, pixelsOf, type Area } from './hideAreas';
import { CodecError, drawMark, MAX_WAITING, PictureEncoder } from './pictureEncoder';
import { Recorder, type Storage } from './recorder';
import type { RecordingReader } from './recordingReader';
import type { MediaData } from './samples';
import { decoderConfigOf, initWith, timescaleOf } from './videoCodec';

/** Between two pictures that are looked at. */
const LOOK_S = 0.2;
/** Lower than in the Tools tab: to hide a bag is better than to show a person. */
const MIN_CONFIDENCE = 0.3;
const HIDDEN_CLASSES: ClassName[] = ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'];
/** A hidden area has this many blocks along its longer side: a head is about one. */
const BLOCKS = 7;

type Sound = Exclude<MediaData, { type: 'init' }>;

/** The pictures from `from` up to `to` in the order in which they are shown. Who takes one has to close it. */
async function* picturesOf(reader: RecordingReader, from: number, to: number, signal: AbortSignal, onSound: (media: MediaData) => void): AsyncGenerator<{ frame: VideoFrame; second: number }> {
  const config = decoderConfigOf(reader.init);
  const isKnown = typeof VideoDecoder !== 'undefined' && await VideoDecoder.isConfigSupported(config).then(({ supported }) => supported === true, () => false);
  if (!isKnown) throw new CodecError(config.codec);
  const waiting: VideoFrame[] = [];
  let error: unknown = null;
  let isOver = false;
  let isFed = false;
  // Both sides wait for a change of the other, never for a time: timers are slow in a hidden window.
  let waiters: (() => void)[] = [];
  const changed = (): void => { const all = waiters; waiters = []; all.forEach((go) => go()); };
  const change = (): Promise<void> => new Promise((resolve) => { waiters.push(resolve); });
  const decoder = new VideoDecoder({
    output: (frame) => { waiting.push(frame); changed(); },
    error: (reason) => { error ??= reason; changed(); },
  });
  decoder.addEventListener('dequeue', changed);
  decoder.configure(config);
  const feed = async (): Promise<void> => {
    for await (const media of reader.samples(from, to)) {
      if (media.type === 'audio') onSound(media);
      if (media.type !== 'video') continue;
      let time = media.decodeTime;
      for (const { data, duration, compositionTimeOffset, isKeyFrame } of media.samples) {
        while (!isOver && error === null && (decoder.decodeQueueSize > MAX_WAITING || waiting.length > MAX_WAITING)) await change();
        if (isOver || error !== null || signal.aborted) return;
        decoder.decode(new EncodedVideoChunk({ type: isKeyFrame ? 'key' : 'delta', timestamp: Math.round((time + compositionTimeOffset) / media.timescale * 1e6), duration: Math.round(duration / media.timescale * 1e6), data }));
        time += duration;
      }
    }
    await decoder.flush();
  };
  const feeding = feed().catch((reason) => { error ??= reason; }).finally(() => { isFed = true; changed(); });
  try {
    for (;;) {
      if (signal.aborted) return;
      if (error !== null) throw error;
      const frame = waiting.shift();
      if (frame === undefined) {
        if (isFed) return;
        await change();
        continue;
      }
      changed();
      const second = frame.timestamp / 1e6;
      if (second < from - 0.001 || second >= to) frame.close();
      else yield { frame, second };
    }
  } finally {
    isOver = true;
    changed();
    waiting.forEach((frame) => frame.close());
    if (decoder.state !== 'closed') decoder.close();
    await feeding;
  }
}

/** Looks for people and vehicles in the part. */
export async function findToHide(reader: RecordingReader, from: number, to: number, settings: AnalysisSettings, signal: AbortSignal, onProgress: (part: number) => void): Promise<FoundAreas> {
  const areas = new FoundAreas();
  const engine = await askEngine(settings);
  try {
    let next = -Infinity;
    for await (const { frame, second } of picturesOf(reader, from, to, signal, () => {})) {
      try {
        if (second < next) continue;
        next = second + LOOK_S - 0.001;
        const told = await engine.detect(() => createImageBitmap(frame), 'hide', HIDDEN_CLASSES, MIN_CONFIDENCE);
        if (told === null) throw new Error('no answer of the model');
        areas.add(second, [...told.found, ...told.weak]);
        onProgress((second - from) / (to - from));
      } finally {
        frame.close();
      }
    }
  } finally {
    engine.stop();
  }
  return areas;
}

const scratch = new OffscreenCanvas(BLOCKS, BLOCKS);

/** Large blocks in place of the areas of `source`, which has the size of the canvas. */
export function hide(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, source: CanvasImageSource, areas: readonly Area[], width: number, height: number): void {
  const small = scratch.getContext('2d')!;
  for (const area of areas) {
    const { x, y, width: w, height: h } = pixelsOf(area, width, height);
    if (w <= 0 || h <= 0) continue;
    const longer = Math.max(w, h);
    const [columns, rows] = [Math.max(1, Math.round(w / longer * BLOCKS)), Math.max(1, Math.round(h / longer * BLOCKS))];
    small.imageSmoothingEnabled = true;
    small.imageSmoothingQuality = 'high';
    small.drawImage(source, x, y, w, h, 0, 0, columns, rows);
    context.imageSmoothingEnabled = false;
    context.drawImage(scratch, 0, 0, columns, rows, x, y, w, h);
  }
}

export interface CopyOptions { withSound: boolean; mark: string; areasAt(second: number): Area[] }

/** Like savePart(), with the pictures changed. It begins exactly at `from`. */
export async function saveHidden(reader: RecordingReader, from: number, to: number, storage: Storage, name: string, details: object | null, { withSound, mark, areasAt }: CopyOptions, signal: AbortSignal, onProgress: (part: number) => void): Promise<Recorder> {
  const timescale = timescaleOf(reader.init);
  const recorder = new Recorder(storage, { format: 'mp4', withAudio: withSound, minutesPerFile: Infinity, nameOf: () => name, ...(details === null ? {} : { detailsOf: () => details }) }, () => {});
  let encoder: PictureEncoder | null = null;
  const sound: Sound[] = [];
  /** From the first picture on, sample by sample. */
  const onSound = (media: MediaData): void => {
    if (!withSound || media.type !== 'audio') return;
    let time = media.decodeTime;
    for (const sample of media.samples) {
      if (time >= from * timescale && time < to * timescale) sound.push({ ...media, decodeTime: time, samples: [sample] });
      time += sample.duration;
    }
  };
  let length = 1 / 25;
  let before = -1;
  try {
    for await (const { frame, second } of picturesOf(reader, from, to, signal, onSound)) {
      try {
        if (encoder === null) {
          encoder = new PictureEncoder(frame.displayWidth, frame.displayHeight, recorder, timescale, (config) => initWith(reader.init, config, withSound), (until) => {
            // Sound has to come behind the pictures of its time: the file begins with a picture.
            while (sound.length > 0 && sound[0].decodeTime <= until) recorder.take(sound.shift()!);
          });
          await encoder.start();
        }
        const { canvas } = encoder;
        const context = canvas.getContext('2d')!;
        context.drawImage(frame, 0, 0, canvas.width, canvas.height);
        hide(context, canvas, areasAt(second), canvas.width, canvas.height);
        drawMark(context, mark, canvas.height); // so that nobody takes the copy for the recording
        if (before >= 0) length = second - before;
        before = second;
      } finally {
        frame.close();
      }
      await encoder.add(second);
      if (recorder.failure !== null) break;
      onProgress((second - from) / (to - from));
    }
    if (recorder.failure === null) await encoder?.finish(length);
  } finally {
    encoder?.close();
    await recorder.stop();
  }
  return recorder;
}
