// Plays a recording in MPEG-DASH (docs/recording/ FR-12) in a <video>: only what
// dashWriter.ts writes, one quality and numbered segments with their times.

interface Segment { time: number; duration: number }
export interface DashTrack { type: string; init: string; media: string; timescale: number; segments: Segment[] }

/** Seconds that are loaded ahead, and kept behind. */
const AHEAD_S = 20;
const BEHIND_S = 30;
/** Times of sound and video differ by less than this at the same place. */
const TOLERANCE_S = 0.1;

/** Null when it is no manifest of this program. */
export function parseDash(text: string): { duration: number; tracks: DashTrack[] } | null {
  const attribute = (tag: string, name: string): string => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '';
  const duration = Number(/^PT([\d.]+)S$/.exec(attribute(/<MPD\b[^>]*>/.exec(text)?.[0] ?? '', 'mediaPresentationDuration'))?.[1]);
  const tracks = [...text.matchAll(/<AdaptationSet\b[\s\S]*?<\/AdaptationSet>/g)].map(([set]): DashTrack => {
    const template = /<SegmentTemplate\b[^>]*>/.exec(set)?.[0] ?? '';
    const segments: Segment[] = [];
    for (const [tag] of set.matchAll(/<S\b[^>]*>/g)) {
      const [time, length, more] = ['t', 'd', 'r'].map((name) => Number(attribute(tag, name)));
      for (let i = 0; i <= more; i++) segments.push({ time: time + i * length, duration: length });
    }
    return {
      type: `${attribute(set, 'mimeType')}; codecs="${attribute(/<Representation\b[^>]*>/.exec(set)?.[0] ?? '', 'codecs')}"`,
      init: attribute(template, 'initialization'), media: attribute(template, 'media'), timescale: Number(attribute(template, 'timescale')), segments,
    };
  });
  const fits = duration > 0 && tracks.length > 0 && tracks.every(({ init, media, timescale, segments }) => /^(video|audio)-init\.mp4$/.test(init) && /^(video|audio)-\$Number%05d\$\.m4s$/.test(media) && timescale > 0 && segments.length > 0);
  return fits ? { duration, tracks } : null;
}

/** The segment that has this second, or the next one after a gap; -1 behind the end. */
export const segmentAt = ({ segments, timescale }: DashTrack, second: number): number => segments.findIndex(({ time, duration }) => (time + duration) / timescale > second + TOLERANCE_S);

/** Until `signal` is aborted. Rejects when the format can't be played, or a file is missing at the start. */
export async function playDash(video: HTMLVideoElement, base: string, signal: AbortSignal, onError: (error: unknown) => void): Promise<void> {
  const load = async (name: string): Promise<ArrayBuffer> => {
    const answer = await fetch(base + name, { signal });
    if (!answer.ok) throw new Error(`${name}: HTTP ${answer.status}`);
    return answer.arrayBuffer();
  };
  const manifest = parseDash(new TextDecoder().decode(await load('manifest.mpd')));
  if (manifest === null) throw new Error('manifest.mpd');
  for (const { type } of manifest.tracks) if (!MediaSource.isTypeSupported(type)) throw new Error(type);
  const source = new MediaSource();
  const url = URL.createObjectURL(source);
  signal.addEventListener('abort', () => URL.revokeObjectURL(url));
  const opened = new Promise<void>((resolve) => { source.addEventListener('sourceopen', () => resolve(), { once: true }); });
  video.src = url;
  await opened;
  source.duration = manifest.duration;

  const step = (buffer: SourceBuffer, act: () => void): Promise<void> => new Promise((resolve, reject) => {
    buffer.addEventListener('updateend', () => resolve(), { once: true });
    try { act(); } catch (error) { reject(error); }
  });
  const loaders = manifest.tracks.map((track) => ({ track, buffer: source.addSourceBuffer(track.type), isLoading: false, isComplete: false }));
  await Promise.all(loaders.map(async ({ track, buffer }) => {
    const init = await load(track.init);
    await step(buffer, () => buffer.appendBuffer(init));
  }));

  /** Up to where this buffer goes on without a gap from the place that is played. */
  const endOf = ({ buffered }: SourceBuffer): number => {
    for (let i = 0; i < buffered.length; i++) if (buffered.start(i) <= video.currentTime + TOLERANCE_S && buffered.end(i) > video.currentTime) return buffered.end(i);
    return video.currentTime;
  };
  const fill = async (loader: typeof loaders[number]): Promise<void> => {
    if (loader.isLoading) return;
    loader.isLoading = true;
    try {
      const { track, buffer } = loader;
      let before = -1;
      for (;;) {
        const end = endOf(buffer);
        const number = segmentAt(track, end);
        loader.isComplete = number === -1;
        if (number === -1 || end - video.currentTime > AHEAD_S || signal.aborted || number === before) break; // the same again: there is a gap here
        before = number;
        const data = await load(track.media.replace('$Number%05d$', String(number + 1).padStart(5, '0')));
        if (signal.aborted) break;
        if (video.currentTime > BEHIND_S * 2) await step(buffer, () => buffer.remove(0, video.currentTime - BEHIND_S));
        await step(buffer, () => buffer.appendBuffer(data));
      }
      if (!signal.aborted && source.readyState === 'open' && loaders.every(({ isComplete, buffer: { updating } }) => isComplete && !updating)) source.endOfStream();
    } catch (error) {
      if (!signal.aborted) onError(error);
    } finally {
      loader.isLoading = false;
    }
  };
  const fillAll = (): void => loaders.forEach((loader) => void fill(loader));
  for (const type of ['timeupdate', 'seeking']) video.addEventListener(type, fillAll, { signal });
  fillAll();
}
