// Encodes pictures with WebCodecs and gives them to a recorder (docs/recording/ FR-14,
// docs/time-lapse/): for video that this page makes, not the camera's own.

import type { Recorder } from './recorder';
import type { VideoConfig } from './videoCodec';

const KEY_S = 2;
/** Decoders and encoders are not given more at a time. */
export const MAX_WAITING = 6;
/** In this order; the first is what every player knows. */
const CODECS = ['avc1.640033', 'avc1.4d0033', 'avc1.42e033', 'vp09.00.51.08'];

/** The browser has no decoder or encoder for it. */
export class CodecError extends Error {}

async function encoderConfig(width: number, height: number): Promise<VideoEncoderConfig> {
  for (const codec of CODECS) {
    // About 6 Mbit/s for 1920x1080.
    const config: VideoEncoderConfig = { codec, width, height, bitrate: Math.min(25e6, Math.max(1e6, width * height * 3)), ...(codec.startsWith('avc1') ? { avc: { format: 'avc' } } : {}) };
    if (typeof VideoEncoder !== 'undefined' && await VideoEncoder.isConfigSupported(config).then(({ supported }) => supported === true, () => false)) return config;
  }
  throw new CodecError('H.264, VP9');
}

/** In the lower left corner. */
export function drawMark(context: OffscreenCanvasRenderingContext2D, text: string, height: number): void {
  const size = Math.max(12, Math.round(height / 36));
  context.font = `${size}px sans-serif`;
  context.fillStyle = 'rgb(0 0 0 / 70%)';
  context.fillRect(0, height - size * 1.6, context.measureText(text).width + size, size * 1.6);
  context.fillStyle = '#fff';
  context.textBaseline = 'middle';
  context.fillText(text, size / 2, height - size * 0.8);
}

export class PictureEncoder {
  /** Pictures are drawn here, then add(). */
  readonly canvas: OffscreenCanvas;
  private readonly encoder: VideoEncoder;
  private error: unknown = null;
  /** Its length is known when the next one comes. */
  private last: { data: Uint8Array; isKeyFrame: boolean; time: number } | null = null;
  private keyAt = -Infinity;
  private goOn = (): void => {};

  /** `onPut`: a picture that lasts until this time went to the recorder. Encoders want even numbers. */
  constructor(width: number, height: number, private readonly recorder: Recorder, private readonly timescale: number, private readonly initOf: (config: VideoConfig) => Uint8Array, private readonly onPut: (until: number) => void = () => {}) {
    this.canvas = new OffscreenCanvas(width & ~1, height & ~1);
    this.encoder = new VideoEncoder({ output: (chunk, more) => this.take(chunk, more), error: (reason) => { this.error ??= reason; this.goOn(); } });
    this.encoder.addEventListener('dequeue', () => this.goOn());
  }

  async start(): Promise<void> {
    this.encoder.configure(await encoderConfig(this.canvas.width, this.canvas.height));
  }

  /** What the canvas shows, at `second`. Returns when the next one may come. */
  async add(second: number): Promise<void> {
    const made = new VideoFrame(this.canvas, { timestamp: Math.round(second * 1e6) });
    const isKey = second - this.keyAt >= KEY_S;
    if (isKey) this.keyAt = second;
    this.encoder.encode(made, { keyFrame: isKey });
    made.close();
    while (this.error === null && this.encoder.encodeQueueSize > MAX_WAITING) await new Promise<void>((resolve) => { this.goOn = resolve; });
    await this.recorder.written();
    if (this.error !== null) throw this.error;
  }

  /** `length`: of the last picture, in seconds. */
  async finish(length: number): Promise<void> {
    await this.encoder.flush();
    if (this.error !== null) throw this.error;
    if (this.last !== null) this.put(this.last.time + Math.round(length * this.timescale));
  }

  close(): void {
    if (this.encoder.state !== 'closed') this.encoder.close();
  }

  private take(chunk: EncodedVideoChunk, more?: EncodedVideoChunkMetadata): void {
    try {
      const told = more?.decoderConfig;
      if (told !== undefined) {
        const description = told.description === undefined ? undefined : new Uint8Array(ArrayBuffer.isView(told.description) ? told.description.buffer.slice(told.description.byteOffset, told.description.byteOffset + told.description.byteLength) : told.description as ArrayBuffer);
        this.recorder.take({ type: 'init', data: this.initOf({ codec: told.codec, codedWidth: this.canvas.width, codedHeight: this.canvas.height, ...(description === undefined ? {} : { description }) }) });
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const time = Math.round(chunk.timestamp / 1e6 * this.timescale);
      this.put(time);
      this.last = { data, isKeyFrame: chunk.type === 'key', time };
    } catch (reason) {
      this.error ??= reason;
    }
  }

  private put(until: number): void {
    if (this.last === null) return;
    const { data, isKeyFrame, time } = this.last;
    this.recorder.take({ type: 'video', timescale: this.timescale, decodeTime: time, samples: [{ data, duration: Math.max(1, until - time), compositionTimeOffset: 0, isKeyFrame }] });
    this.onPut(until);
  }
}
