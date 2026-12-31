// Recording (docs/recording/): one camera, from its player to its files. The
// player can be replaced meanwhile (multi-camera view, after a lost stream).

import type { NativeHttp } from '../nativeHttp';
import type { FileEnd } from './mp4Writer';
import { fileNameOf, Recorder, type Format, type Storage } from './recorder';
import type { MediaData } from './samples';
import { isDue, type Schedule } from './schedule';

declare var RTSPOverWebSocketPlayType: { LIVE: unknown };

export interface RecordingSettings {
  format: Format;
  folder: string;
  minutes: number;
  audio: boolean;
  /** null: always. */
  schedule: Schedule | null;
  /** Old recordings are deleted; 0: no such limit. */
  keepDays: number;
  keepGigabytes: number;
}

/** The native host takes one message at a time; a larger one holds it up. */
const MAX_WRITE = 512 * 1024;
const TICK_MS = 500;
/** Without a picture for this long the file is finished; the next one begins another. */
const SILENT_MS = 5000;

function base64(data: Uint8Array): string {
  let text = '';
  for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000));
  return btoa(text);
}

function storageIn(http: NativeHttp, folder: string): Storage {
  let id = '';
  const write = async (data: Uint8Array): Promise<number> => {
    let free = Infinity;
    for (let at = 0; at < data.length; at += MAX_WRITE) free = await http.writeRecording(id, base64(data.subarray(at, at + MAX_WRITE)));
    return free;
  };
  return {
    open: async (name) => {
      const file = await http.openRecording(folder, `${name}.mp4`);
      id = file.id;
      return file.name;
    },
    write,
    close: async (end: FileEnd | null) => {
      if (end !== null) await write(end.append);
      await http.closeRecording(id, end === null ? '' : base64(end.patch), end?.offset ?? 0);
    },
  };
}

/** MPEG-DASH: a new folder, and whole files in it. */
function folderStorageIn(http: NativeHttp, folder: string): Storage {
  let id = '';
  return {
    open: async (name) => {
      const made = await http.openRecordingFolder(folder, name);
      id = made.id;
      return `${made.name}/manifest.mpd`;
    },
    write: async (data, file) => {
      let free = Infinity;
      for (let at = 0; at < data.length; at += MAX_WRITE) {
        free = await http.writeRecordingFile(id, file!, base64(data.subarray(at, at + MAX_WRITE)), at + MAX_WRITE < data.length);
      }
      return free;
    },
    close: () => http.closeRecordingFolder(id),
  };
}

export const isLive = (player: any): boolean => (player.playType ?? null) === null || player.playType === RTSPOverWebSocketPlayType.LIVE;

export const canRecord = (player: any): boolean => Boolean(player) && 'mediaCallback' in player; // from player 1.1.24

export class CameraRecording {
  readonly recorder: Recorder;
  /** When the last picture came. */
  heard = -Infinity;
  private player: any = null;
  private isTaking = false;
  private readonly timer: number;
  private readonly schedule: Schedule | null;

  /** `onTick`: about twice a second. `onError`: it ended by itself, see `recorder.failure`; stop() is still needed. */
  constructor(http: NativeHttp, { format, folder, minutes, audio, schedule }: RecordingSettings, onTick: () => void, onError: () => void) {
    this.schedule = schedule;
    this.recorder = new Recorder((format === 'dash' ? folderStorageIn : storageIn)(http, folder), {
      format, withAudio: audio, minutesPerFile: minutes,
      nameOf: () => fileNameOf(String(this.player?.hostname ?? ''), String(this.player?.channel ?? '1'), new Date()),
    }, onError);
    this.timer = window.setInterval(() => {
      if (this.isTaking && !(this.isReceiving && this.isDue)) this.pause();
      onTick();
    }, TICK_MS);
  }

  /** Now is one of the times at which it records. */
  get isDue(): boolean {
    return this.schedule === null || isDue(this.schedule, new Date());
  }

  get isReceiving(): boolean {
    return performance.now() - this.heard < SILENT_MS;
  }

  /** Pictures go into a file: it has begun, with a key frame (issue #169). */
  get isRecording(): boolean {
    return this.isReceiving && this.isDue && this.recorder.hasFile;
  }

  attach(player: any): void {
    this.detach();
    this.player = player;
    player.mediaCallback = (media: MediaData): void => {
      if (media.type !== 'init') {
        if (!isLive(player) || !this.isDue) return;
        if (media.type === 'video') {
          this.heard = performance.now();
          this.isTaking = true;
        }
      }
      this.recorder.take(media);
    };
  }

  /** The player goes away: what it gave is a finished file. */
  detach(): void {
    if (this.player === null) return;
    this.player.mediaCallback = null;
    this.pause();
    this.player = null;
    this.heard = -Infinity;
  }

  private pause(): void {
    this.isTaking = false;
    this.recorder.pause();
  }

  /** What waits is still written. */
  async stop(): Promise<void> {
    window.clearInterval(this.timer);
    this.detach();
    await this.recorder.stop();
  }
}
