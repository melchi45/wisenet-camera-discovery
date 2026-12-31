// Recording (docs/recording/ FR-9): whether an event asks for recording now, and
// the video from just before one. DOM-free; times in milliseconds.

import type { OnvifEventNotification } from '../onvifEvents';
import { readActiveState } from '../onvifEvents';
import type { MediaData } from './samples';

/** A state that is on and not repeated counts for this long: some cameras never say "off". */
const MAX_HOLD = 5 * 60 * 1000;

const itemsText = (items: OnvifEventNotification['source']): string => items.map(({ name, value }) => `${name}=${value}`).join(',');

export class EventWatch {
  private until = -Infinity;
  /** States that are on, with the time of their last message. */
  private readonly on = new Map<string, number>();

  constructor(private readonly afterMs: number) {}

  /** Something that happens at once. */
  note(now: number): void {
    this.until = now + this.afterMs;
  }

  noteOnvif(notification: OnvifEventNotification, now: number): void {
    const place = `${notification.topicPath}|${itemsText(notification.source)}#`;
    const key = place + itemsText(notification.key);
    const active = notification.propertyOperation === 'Deleted' ? false : readActiveState(notification);
    if (active === false) {
      // An "off" without a key is for all of them, as in OnvifEventEdgeTracker.
      const ended = [...this.on.keys()].filter((one) => one === key || (notification.key.length === 0 && one.startsWith(place)));
      ended.forEach((one) => this.on.delete(one));
      if (ended.length > 0) this.note(now);
    } else if (notification.propertyOperation !== 'Initialized') { // that tells how things are, not that something happens
      if (active === true) this.on.set(key, now);
      this.note(now);
    } else if (this.on.has(key)) this.on.set(key, now);
  }

  isActive(now: number): boolean {
    for (const [key, heard] of this.on) if (now - heard > MAX_HOLD) this.on.delete(key);
    return this.on.size > 0 || now < this.until;
  }
}

/** Kept from before an event, in seconds; more, back to a key frame. */
export const BEFORE_S = 5;
const MAX_BYTES = 64 * 1024 ** 2;

interface Group { media: MediaData[]; start: number; bytes: number }

/** The last seconds of a stream, from a key frame on. */
export class BeforeBuffer {
  private groups: Group[] = [];

  clear(): void {
    this.groups = [];
  }

  add(media: MediaData): void {
    if (media.type === 'init') return;
    const last = this.groups[this.groups.length - 1];
    const bytes = media.samples.reduce((sum, { data }) => sum + data.length, 0);
    if (media.type === 'audio') {
      if (last !== undefined) this.append(last, media, bytes);
      return;
    }
    const start = media.decodeTime / media.timescale;
    // Not cut at the key frame: Recorder and its writers find it among the samples.
    if (media.samples.some(({ isKeyFrame }) => isKeyFrame)) {
      const first = this.groups[0];
      if (first !== undefined && (start < first.start || start - first.start > 600)) this.clear(); // the camera's clock was set
      this.groups.push({ media: [media], start, bytes });
    } else if (last !== undefined) this.append(last, media, bytes);
    while (this.groups.length > 1 && start - this.groups[1].start >= BEFORE_S) this.groups.shift();
    while (this.groups.reduce((sum, group) => sum + group.bytes, 0) > MAX_BYTES) this.groups.shift();
  }

  private append(group: Group, media: MediaData, bytes: number): void {
    group.media.push(media);
    group.bytes += bytes;
  }

  /** Everything that is kept, once. */
  take(): MediaData[] {
    const media = this.groups.flatMap((group) => group.media);
    this.clear();
    return media;
  }
}
