// Recording (docs/recording/): one camera, from its player to its files. The
// player can be replaced meanwhile (multi-camera view, after a lost stream).

import type { NativeHttp } from '../nativeHttp';
import { getOnvifToastSettings } from '../../../component/settings-dashboard/settings-dashboard';
import { describeOnvifEvent, matchesTopicFilter, parseOnvifEventNotifications } from '../onvifEvents';
import { BeforeBuffer, EventWatch } from './eventWatch';
import type { FileEnd } from './mp4Writer';
import { fileNameOf, Recorder, type Format, type Storage } from './recorder';
import type { MediaData } from './samples';
import { isDue, type Schedule } from './schedule';

declare var RTSPOverWebSocketPlayType: { LIVE: unknown; PLAYBACK: unknown };
declare var chrome: any;

export interface RecordingSettings {
  format: Format;
  folder: string;
  minutes: number;
  audio: boolean;
  /** An evidence file for each recording. */
  evidence: boolean;
  /** null: always. */
  schedule: Schedule | null;
  /** Records only on events, until this many seconds after one; 0: always. */
  eventSeconds: number;
  /** Old recordings are deleted; 0: no such limit. */
  keepDays: number;
  keepGigabytes: number;
}

/** A range of Playback, saved as one recording. `nameTime`: `at` milliseconds as the camera's wall clock. */
export interface PlaybackRange { start: number; end: number; nameTime(at: number): Date }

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

export function storageIn(http: NativeHttp, folder: string, isKept: boolean): Storage {
  let id = '';
  const write = async (data: Uint8Array): Promise<number> => {
    let free = Infinity;
    for (let at = 0; at < data.length; at += MAX_WRITE) free = await http.writeRecording(id, base64(data.subarray(at, at + MAX_WRITE)));
    return free;
  };
  return {
    open: async (name) => {
      const file = await http.openRecording(folder, `${name}.mp4`, isKept);
      id = file.id;
      return file.name;
    },
    write,
    close: async (end: FileEnd | null, details) => {
      if (end !== null) await write(end.append);
      return http.closeRecording(id, end === null ? '' : base64(end.patch), end?.offset ?? 0, details);
    },
  };
}

/** MPEG-DASH: a new folder, and whole files in it. */
function folderStorageIn(http: NativeHttp, folder: string, isKept: boolean): Storage {
  let id = '';
  return {
    open: async (name) => {
      const made = await http.openRecordingFolder(folder, name, isKept);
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
    close: (_, details) => http.closeRecordingFolder(id, details),
  };
}

export const isLive = (player: any): boolean => (player.playType ?? null) === null || player.playType === RTSPOverWebSocketPlayType.LIVE;

export const canRecord = (player: any): boolean => Boolean(player) && 'mediaCallback' in player; // from player 1.1.24

/** What is known about a camera, for the evidence file. */
export type CameraDetails = Partial<Record<'name' | 'model' | 'serialNumber' | 'macAddress' | 'firmware', string>>;

export class CameraRecording {
  /** The camera's time of its last picture, as the player told it. */
  private cameraTime = '';
  readonly recorder: Recorder;
  /** When the last picture came. */
  heard = -Infinity;
  private player: any = null;
  private isTaking = false;
  private readonly timer: number;
  private readonly schedule: Schedule | null;
  private readonly watch: EventWatch | null;
  private readonly before = new BeforeBuffer();

  /** `range`: of Playback; else Live is recorded. `onTick`: about twice a second. `onError`: it ended by itself, see `recorder.failure`; stop() is still needed. */
  constructor(http: NativeHttp, { format, folder, minutes, audio, schedule, eventSeconds, evidence }: RecordingSettings, detailsOf: () => CameraDetails, onTick: () => void, onError: () => void,
    private readonly range: PlaybackRange | null = null) {
    this.schedule = schedule;
    this.watch = eventSeconds > 0 ? new EventWatch(eventSeconds * 1000) : null;
    this.recorder = new Recorder((format === 'dash' ? folderStorageIn : storageIn)(http, folder, range !== null), {
      format, withAudio: audio, minutesPerFile: range === null ? minutes : Infinity,
      nameOf: () => fileNameOf(String(this.player?.hostname ?? ''), String(this.player?.channel ?? '1'),
        range === null ? new Date() : range.nameTime(range.start + this.recorder.seconds * 1000)),
      detailsOf: !evidence ? undefined : ({ startedAt, endedAt, seconds }) => ({
        ...detailsOf(), address: String(this.player?.hostname ?? ''), channel: String(this.player?.channel ?? '1'), cameraTime: this.cameraTime,
        ...(range === null ? {} : { rangeStart: new Date(range.start).toISOString(), rangeEnd: new Date(range.end).toISOString() }),
        startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(), seconds, format, sound: audio, program: `Wisenet IP Installer ${chrome.runtime.getManifest().version}`,
      }),
    }, onError);
    this.timer = window.setInterval(() => {
      // A camera can be silent for a while between two parts of a range.
      if (range === null && this.isTaking && !(this.isReceiving && this.isDue && !this.isWaitingForEvent)) this.pause();
      if (!this.isReceiving) this.before.clear();
      onTick();
    }, TICK_MS);
  }

  /** Now is one of the times at which it records. */
  get isDue(): boolean {
    return this.schedule === null || isDue(this.schedule, new Date());
  }

  get isWaitingForEvent(): boolean {
    return this.watch !== null && !this.watch.isActive(performance.now());
  }

  /** A rule of the video analysis was met. */
  noteEvent(): void {
    this.watch?.note(performance.now());
  }

  /** From the player's `timestamp` event. */
  noteTime(timestamp: unknown): void {
    if (typeof timestamp === 'string' && !Number.isNaN(Date.parse(timestamp))) this.cameraTime = timestamp;
  }

  /** The camera's metadata. Its events count when the topic filter of the settings lets them pass. */
  noteMetadata(xml: unknown): void {
    if (this.watch === null || typeof xml !== 'string') return;
    const { topicFilter } = getOnvifToastSettings();
    for (const notification of parseOnvifEventNotifications(xml)) {
      if (matchesTopicFilter(topicFilter, notification, describeOnvifEvent(notification).label)) this.watch.noteOnvif(notification, performance.now());
    }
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
      if (media.type === 'init') {
        if (!this.recorder.isKnownInit(media.data)) this.before.clear();
        this.recorder.take(media);
        return;
      }
      if (!(this.range === null ? isLive(player) : player.playType === RTSPOverWebSocketPlayType.PLAYBACK) || !this.isDue) {
        this.before.clear();
        return;
      }
      if (media.type === 'video') this.heard = performance.now();
      if (this.isWaitingForEvent) {
        if (this.isTaking) this.pause();
        this.before.add(media);
        return;
      }
      this.before.take().forEach(this.recorder.take);
      if (media.type === 'video') this.isTaking = true;
      this.recorder.take(media);
    };
  }

  /** The player goes away: what it gave is a finished file. */
  detach(): void {
    if (this.player === null) return;
    this.player.mediaCallback = null;
    this.before.clear();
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
