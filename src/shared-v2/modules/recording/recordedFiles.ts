// Recordings that were made (docs/recording/ FR-12): what their names tell, and how
// they are chosen. DOM-free; recordingsDialog.ts shows them.

/** As the native host lists it (recordingLibrary.ts). `size`: null for MPEG-DASH. `isMade`: recorded live, by its own list. */
export interface RecordedFile { id: string; name: string; folder: string; isFolder: boolean; size: number | null; changed: number; hasEvidence: boolean; isMade?: boolean }

/** `day` and `time`: the PC's, or the camera's for a saved range of Playback, as the file is named. `kind`: what this page made: a copy with people hidden (FR-14), or a time-lapse (docs/time-lapse/), whose seconds are not those of the clock. */
export interface Recorded extends RecordedFile { address: string; channel: string; day: string; time: string; order: string; kind: '' | 'hidden' | 'timelapse' }

/** Written to within this time: it may still be going on. Not one from the future: a clock was wrong then. */
const BUSY_MS = 15_000;

/** Null for another name. */
export function recordedOf(file: RecordedFile): Recorded | null {
  const match = /^(.+)_ch([^_]+)_(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)(?:_(hidden|timelapse))?(?:-(\d+))?(?:\.mp4)?$/.exec(file.name);
  if (match === null) return null;
  const [, address, channel, year, month, day, hour, minute, second, kind = '', number = '1'] = match;
  return {
    ...file, address, channel, day: `${year}-${month}-${day}`, time: `${hour}:${minute}:${second}`,
    order: `${year}${month}${day}${hour}${minute}${second}${number.padStart(3, '0')}${kind}`, kind: kind as Recorded['kind'],
  };
}

export const cameraOf = ({ address, channel }: Pick<Recorded, 'address' | 'channel'>): string => `${address}/${channel}`;
export const isBusy = ({ changed }: RecordedFile, now: number): boolean => Math.abs(now - changed) < BUSY_MS;

/** Newest first. */
export function sorted(files: readonly RecordedFile[]): Recorded[] {
  return files.map(recordedOf).filter((one): one is Recorded => one !== null).sort((a, b) => (a.order < b.order ? 1 : a.order > b.order ? -1 : a.name.localeCompare(b.name)));
}

/** '' for every camera, every day. */
export const chosen = (list: readonly Recorded[], camera: string, day: string): Recorded[] =>
  list.filter((one) => (camera === '' || cameraOf(one) === camera) && (day === '' || one.day === day));

/** What the same camera recorded after this one; `list` is sorted. */
export function nextOf(list: readonly Recorded[], current: Recorded): Recorded | undefined {
  const same = list.filter((one) => cameraOf(one) === cameraOf(current) && one.kind === current.kind);
  return same[same.findIndex(({ id }) => id === current.id) - 1];
}

/** The PC's time that the name tells. */
export const startOf = ({ day, time }: Recorded): number => new Date(`${day}T${time}`).getTime();

/** Where a camera's picture of this moment is; `second`: from the start of the recording. */
export function recordingAt(list: readonly Recorded[], camera: string, at: number): { recording: Recorded; second: number } | null {
  const fitting = list.filter((one) => one.kind === '' && cameraOf(one) === camera && startOf(one) <= at && one.changed >= at);
  // What was cut out or saved later can have a start that fits, and was written long after its end.
  const made = fitting.filter(({ isMade }) => isMade === true);
  const [recording] = (made.length > 0 ? made : fitting).sort((a, b) => startOf(b) - startOf(a));
  return recording === undefined ? null : { recording, second: (at - startOf(recording)) / 1000 };
}
