// Saves a part of a recording as a recording of its own (docs/recording/ FR-13).
// DOM-free: the reader gives the samples, the recorder writes them.

import { Recorder, type Storage } from './recorder';
import { hasSound, type RecordingReader } from './recordingReader';

/** `name`: without an extension. `detailsOf`: for an evidence file, or none. Rejects with the reason; the file then
 *  has what came until then. Aborted, it ends in the same way, without a reason. */
export async function savePart(reader: RecordingReader, from: number, to: number, storage: Storage, name: string, details: object | null, signal: AbortSignal, onProgress: (part: number) => void): Promise<Recorder> {
  const recorder = new Recorder(storage, { format: 'mp4', withAudio: hasSound(reader.init), minutesPerFile: Infinity, nameOf: () => name, ...(details === null ? {} : { detailsOf: () => details }) }, () => {});
  recorder.take({ type: 'init', data: reader.init });
  try {
    for await (const media of reader.samples(from, to)) {
      if (signal.aborted || recorder.failure !== null) break;
      recorder.take(media);
      await recorder.written(); // the disk can be slower than the reading
      onProgress(Math.min(1, recorder.seconds / (to - from)));
    }
  } finally {
    await recorder.stop();
  }
  return recorder;
}
