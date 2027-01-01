// FR-12.17 (ROADMAP F56, step 1): tells that there is a newer release on GitHub. DOM-free.
// Nothing is installed: an extension can't write its own files.

const REPOSITORY = 'melchi45/wisenet-camera-discovery';
const LATEST = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download/`;
export const NEWS_URL = `https://github.com/${REPOSITORY}#milestones`;

const KEY = 'wisenet-update-check';
const DAY_MS = 24 * 3600 * 1000;
/** After a check that did not work, e.g. without internet. */
const RETRY_MS = 3600 * 1000;
const TIMEOUT_MS = 15_000;

export interface Release { version: string; /** The zip for this system. */ url: string }
export interface UpdateState {
  isEnabled: boolean;
  /** ms; 0: never. */
  checkedAt: number;
  triedAt: number;
  latest: Release | null;
  /** The user does not want to hear of this one again. */
  skipped: string;
}

const parts = (version: string): number[] | null => (/^\d{1,6}(\.\d{1,6}){0,3}$/.test(version) ? version.split('.').map(Number) : null);

/** False for anything that is no plain version. */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [parts(version), parts(than)];
  if (a === null || b === null) return false;
  for (let i = 0; i < 4; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

const isOwnDownload = (url: unknown): url is string => typeof url === 'string' && url.startsWith(DOWNLOADS) && url.endsWith('.zip') && !url.includes('..');

/** What GitHub answers -> the release, or null when it is none that can be offered. */
export function readRelease(answer: any, isWindows: boolean): Release | null {
  const version = String(answer?.tag_name ?? '').replace(/^v/, '');
  if (parts(version) === null || answer.draft === true || answer.prerelease === true || !Array.isArray(answer.assets)) return null;
  const urls: string[] = answer.assets.map((asset: any) => asset?.browser_download_url).filter(isOwnDownload);
  const [windows, others] = [urls.find((url) => url.endsWith('-windows.zip')), urls.find((url) => !url.endsWith('-windows.zip'))];
  const url = isWindows ? windows ?? others : others; // without a file it is still being built
  return url === undefined ? null : { version, url };
}

export function readState(raw: string | null): UpdateState {
  let value: any = null;
  try {
    value = JSON.parse(raw ?? 'null');
  } catch { /* as if nothing was kept */ }
  const time = (given: unknown): number => (typeof given === 'number' && given > 0 && given <= Date.now() ? given : 0); // a clock that was wrong
  const latest = value?.latest;
  return {
    isEnabled: value?.isEnabled !== false,
    checkedAt: time(value?.checkedAt),
    triedAt: time(value?.triedAt),
    latest: typeof latest?.version === 'string' && parts(latest.version) !== null && isOwnDownload(latest.url) ? { version: latest.version, url: latest.url } : null,
    skipped: typeof value?.skipped === 'string' ? value.skipped : '',
  };
}

export const isDue = ({ isEnabled, checkedAt, triedAt }: UpdateState, now: number): boolean => isEnabled && now - checkedAt >= DAY_MS && now - triedAt >= RETRY_MS;

export function updateState(): UpdateState {
  try {
    return readState(localStorage.getItem(KEY));
  } catch {
    return readState(null);
  }
}

export function changeState(change: Partial<UpdateState>): UpdateState {
  const state = { ...updateState(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch { /* until the window closes */ }
  return state;
}

/** Throws when GitHub can't be asked. */
export async function checkNow(isWindows: boolean): Promise<UpdateState> {
  changeState({ triedAt: Date.now() });
  const response = await fetch(LATEST, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return changeState({ checkedAt: Date.now(), latest: readRelease(await response.json(), isWindows) });
}
