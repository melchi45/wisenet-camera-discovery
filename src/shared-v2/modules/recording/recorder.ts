// Recording (docs/recording/): which file a sample goes into. DOM-free.

import { DashWriter, type DashFile } from './dashWriter';
import { Mp4Writer, type FileEnd } from './mp4Writer';
import type { MediaData } from './samples';

export const FORMATS = ['mp4', 'dash'] as const;
export type Format = (typeof FORMATS)[number];

/** The native host's side. Each call is made after the one before has ended. */
export interface Storage {
  /** Returns the file's name; the host adds a number when it is taken. */
  open(name: string): Promise<string>;
  /** Returns the bytes that are free on the disk. `file`: for MPEG-DASH, the one in the folder. */
  write(data: Uint8Array, file?: string): Promise<number>;
  /** `details`: for an evidence file, else null. Returns why there is none, null when all is well. */
  close(end: FileEnd | null, details: object | null): Promise<string | null>;
}

export interface RecorderOptions {
  format: Format;
  withAudio: boolean;
  minutesPerFile: number;
  /** Without an extension. */
  nameOf(): string;
  /** For the evidence file of each recording; without it there is none. */
  detailsOf?(file: { startedAt: Date; endedAt: Date; seconds: number }): object;
}

/** Fewer free bytes than this end the recording. */
export const MIN_FREE = 1024 ** 3;
/** More waiting than this: the disk is slower than the camera. */
const MAX_WAITING = 128 * 1024 ** 2;

export type RecorderError = 'diskFull' | 'tooSlow' | 'failed';

export class Recorder {
  /** Bytes of the finished files and the current one. */
  bytes = 0;
  /** Seconds of video in all files. */
  get seconds(): number {
    return this.finishedSeconds + (this.writer?.seconds ?? 0);
  }
  fileName = '';
  /** Whether a file is being written. Between two, the next key frame is waited for. */
  get hasFile(): boolean {
    return this.writer !== null;
  }
  /** Why it ended by itself, or why the end could not be written. */
  failure: { error: RecorderError; reason: string } | null = null;
  files = 0;
  /** Why the last evidence file could not be written. The recording itself is there. */
  evidenceError: string | null = null;
  private startedAt = new Date();
  private finishedSeconds = 0;
  private init: Uint8Array | null = null;
  private writer: Mp4Writer | DashWriter | null = null;
  private work: Promise<void> = Promise.resolve();
  private waitingBytes = 0;
  private isEnded = false;

  /** `onError` when it ended by itself; not after stop(), see `failure`. */
  constructor(private readonly storage: Storage, private readonly options: RecorderOptions, private readonly onError: () => void) {}

  /** The player repeats its init segment, for a new callback or a new session. */
  isKnownInit(data: Uint8Array): boolean {
    return this.init !== null && this.init.length === data.length && this.init.every((byte, i) => byte === data[i]);
  }

  /** For the player's `mediaCallback`. */
  readonly take = (media: MediaData): void => {
    if (this.isEnded) return;
    if (media.type === 'init') {
      if (this.isKnownInit(media.data)) return; // goes on in the file
      this.endFile();
      this.init = media.data.slice();
      return;
    }
    if (this.init === null) return;
    if (this.writer !== null && !this.writer.follows(media)) this.endFile();
    // A new file begins with a key frame, which can stand anywhere among the samples.
    if (this.writer !== null && media.type === 'video' && this.writer.seconds >= this.options.minutesPerFile * 60) {
      const key = media.samples.findIndex(({ isKeyFrame }) => isKeyFrame);
      if (key >= 0) {
        this.put(this.writer.add({ ...media, samples: media.samples.slice(0, key) }));
        this.endFile();
        const passed = media.samples.slice(0, key).reduce((sum, { duration }) => sum + duration, 0);
        media = { ...media, decodeTime: media.decodeTime + passed, samples: media.samples.slice(key) };
      }
    }
    if (this.writer === null) {
      if (media.type !== 'video' || !media.samples.some(({ isKeyFrame }) => isKeyFrame)) return;
      this.startFile();
    }
    if (this.writer !== null) this.put(this.writer.add(media));
  };

  /** Ends the file; the next picture begins another. For a stopped video. */
  pause(): void {
    this.endFile();
  }

  /** When all that was taken so far is on the disk, or it failed. */
  written(): Promise<void> {
    return this.work;
  }

  async stop(): Promise<void> {
    this.endFile();
    this.isEnded = true;
    await this.work;
  }

  private startFile(): void {
    try {
      const { format, withAudio } = this.options;
      this.writer = new (format === 'dash' ? DashWriter : Mp4Writer)(this.init!, withAudio, new Date());
    } catch (error) {
      this.fail('failed', error);
      return;
    }
    this.startedAt = new Date();
    const name = this.options.nameOf();
    this.queue(async () => {
      this.fileName = await this.storage.open(name);
      this.files++;
    });
    this.put(this.writer instanceof DashWriter ? this.writer.head : [this.writer.head]);
  }

  private endFile(): void {
    const writer = this.writer;
    if (writer === null) return;
    this.writer = null;
    this.finishedSeconds += writer.seconds;
    const details = this.options.detailsOf?.({ startedAt: this.startedAt, endedAt: new Date(), seconds: writer.seconds }) ?? null;
    const close = (end: FileEnd | null): void => this.queue(async () => { this.evidenceError = await this.storage.close(end, details) ?? this.evidenceError; });
    if (writer instanceof DashWriter) {
      this.put(writer.finish(), true);
      close(null);
      return;
    }
    const end = writer.finish();
    this.bytes += end?.append.length ?? 0;
    close(end);
  }

  /** `isLast`: a full or slow disk must not end what is ending. */
  private put(pieces: readonly (Uint8Array | DashFile)[], isLast = false): void {
    for (const piece of pieces) {
      const [data, file] = piece instanceof Uint8Array ? [piece] : [piece.data, piece.file];
      // Each manifest replaces the one before.
      if (file !== 'manifest.mpd') this.bytes += data.length;
      this.waitingBytes += data.length;
      this.queue(async () => {
        const free = await this.storage.write(data, file);
        this.waitingBytes -= data.length;
        if (free < MIN_FREE && !isLast) this.fail('diskFull', '');
      });
    }
    if (this.waitingBytes > MAX_WAITING && !isLast) this.fail('tooSlow', '');
  }

  private queue(task: () => Promise<void>): void {
    this.work = this.work.then(task).catch((error) => this.fail('failed', error));
  }

  private fail(error: RecorderError, reason: unknown): void {
    if (this.failure !== null || (this.isEnded && error !== 'failed')) return;
    this.failure = { error, reason: String((reason as Error)?.message ?? reason) };
    const wasEnded = this.isEnded;
    this.isEnded = true;
    if (error !== 'failed') this.endFile(); // what there is can still be finished
    this.writer = null;
    if (!wasEnded) this.onError();
  }
}

const two = (value: number): string => String(value).padStart(2, '0');

/** "192.168.0.10_ch1_20261231-103000", with the PC's time. */
export function fileNameOf(host: string, channel: string, at: Date): string {
  const safe = (text: string): string => text.replace(/[^A-Za-z0-9.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 60);
  return `${safe(host) || 'camera'}_ch${safe(channel) || '1'}_${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-`
    + `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
}
