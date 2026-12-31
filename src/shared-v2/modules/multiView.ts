// Several players at once -- SRS FR-2.18 (multi-camera view, multiViewDialog.ts)
// and FR-5.5 (channel grid, channelGrid.ts). DOM-free rules.

/** 2x2. */
export const TILE_COUNT = 4;
/** 3x3. */
export const LARGE_TILE_COUNT = 9;

/** A layout of the channel grid. `large`: columns and rows of the selected channel's place, with the others beside it. */
export interface GridLayout { id: string; label: string; tiles: number; columns: number; rows: number; large?: number }

export const DEFAULT_LAYOUT = '4';
export const GRID_LAYOUTS: readonly GridLayout[] = [
  { id: '1', label: '1×1', tiles: 1, columns: 1, rows: 1 },
  { id: '1x2', label: '1×2', tiles: 2, columns: 2, rows: 1 },
  { id: '2x1', label: '2×1', tiles: 2, columns: 1, rows: 2 },
  { id: DEFAULT_LAYOUT, label: '2×2', tiles: TILE_COUNT, columns: 2, rows: 2 },
  { id: '1+3', label: '1+3', tiles: 4, columns: 4, rows: 3, large: 3 },
  { id: '1+5', label: '1+5', tiles: 6, columns: 3, rows: 3, large: 2 },
  { id: '9', label: '3×3', tiles: LARGE_TILE_COUNT, columns: 3, rows: 3 },
];

/** What a camera with `channels` can use. `narrow`: the small tiles would be too small there. */
export const gridLayouts = (channels: number, narrow: boolean): GridLayout[] => GRID_LAYOUTS.filter(({ tiles, large }) =>
  !(narrow && (large !== undefined || tiles > TILE_COUNT)) && (tiles <= TILE_COUNT || channels > TILE_COUNT) && (large === undefined || channels > 2));

/** Columns and rows for the tiles of a page, which can be fewer than the layout has. */
export function gridShape(layout: GridLayout, tiles: number): { columns: number; rows: number } {
  if (tiles <= 1) return { columns: 1, rows: 1 };
  if (layout.large !== undefined || tiles === layout.tiles) return { columns: layout.columns, rows: layout.rows };
  const columns = Math.min(layout.columns, Math.ceil(Math.sqrt(tiles)));
  return { columns, rows: Math.ceil(tiles / columns) };
}

/** The start of the page that has `index` on it. */
export function pageStart(index: number, perPage: number): number {
  return Math.floor(index / perPage) * perPage;
}

/** The listed cameras that were chosen; all of them when none of these was.
 *  `key`: what a camera is remembered by. */
export function chosenCameras<T>(listed: T[], chosen: ReadonlySet<string>, key: (camera: T) => string): T[] {
  const found = listed.filter((camera) => chosen.has(key(camera)));
  return found.length > 0 ? found : listed;
}

/** What to remember. Every listed camera ticked is no choice, so that a new one
 *  shows too. A chosen camera that is not listed now stays chosen. */
export function rememberChoice(listed: string[], ticked: string[], before: ReadonlySet<string>): string[] {
  const others = [...before].filter((key) => !listed.includes(key));
  return ticked.length === listed.length ? others : [...others, ...ticked];
}

/** A tile without video after this long is closed; its Try again starts it. */
export const TILE_TIMEOUT_MS = 20000;
/** A tile is about this wide, so a larger picture is only more to decode. */
const TILE_PICTURE_WIDTH = 800;

export interface StreamProfile {
  Profile: number;
  Name: string;
  EncodingType: string;
  Resolution: string;
}

const size = (profile: StreamProfile): number[] => /^(\d+)x(\d+)$/i.exec(profile.Resolution ?? '')?.slice(1).map(Number) ?? [];
const area = (profile: StreamProfile): number => size(profile)[0] * size(profile)[1];
/** H.264, then H.265, then MJPEG. */
const codec = (profile: StreamProfile): number => {
  const index = ['H264', 'H265'].indexOf(String(profile.EncodingType).replace('.', '').toUpperCase());
  return index === -1 ? 2 : index;
};

/** For one channel that fills the panel (FR-5.5): the profile that the user
 *  chose, otherwise the largest picture. */
export function pickFullProfile(profiles: StreamProfile[], preferred: string): StreamProfile | undefined {
  return profiles.find((profile) => profile.Name === preferred)
    ?? profiles.filter((profile) => size(profile).length === 2).sort((a, b) => area(b) - area(a) || codec(a) - codec(b))[0]
    ?? profiles[0];
}

/** The largest picture that is not wider than a tile, otherwise the smallest
 *  one. For the same size H.264, then H.265, then MJPEG. */
export function pickTileProfile(profiles: StreamProfile[]): StreamProfile | undefined {
  const known = profiles.filter((profile) => size(profile).length === 2);
  const small = known.filter((profile) => size(profile)[0] <= TILE_PICTURE_WIDTH);
  const larger = small.length > 0 ? -1 : 1;
  return (small.length > 0 ? small : known).sort((a, b) => larger * (area(a) - area(b)) || codec(a) - codec(b))[0] ?? profiles[0];
}

/** SUNAPI's 401 / 490, and what the player reports for the same two RTSP
 *  answers (0x0206, 0x020B). Asking again would lock the camera's account. */
export function isLoginRefused(errorCode: unknown): boolean {
  return [401, 490, 0x0206, 0x020b].includes(Number(errorCode));
}

/** Of these, the ones that say "locked", not "wrong password". */
export function isDeviceLocked(errorCode: unknown): boolean {
  return [490, 0x020b].includes(Number(errorCode));
}

/** Logins of several players to ONE camera: one after another, and none after a
 *  refusal. At the same time, a wrong password would count once for each. */
export class LoginTurns {
  refused = false;
  private last: Promise<unknown> = Promise.resolve();

  /** undefined when it is not `wanted` any more when its turn comes. */
  run<T>(wanted: () => boolean, login: () => Promise<T>): Promise<T | undefined> {
    const before = this.last;
    const mine = (async () => {
      await before.catch(() => {});
      if (!wanted()) return undefined;
      if (this.refused) throw Object.assign(new Error('refused before'), { errorCode: 401 });
      try {
        return await login();
      } catch (error) {
        // Before the next one wakes up, and also when nobody waits for this one now.
        if (isLoginRefused((error as { errorCode?: unknown } | null)?.errorCode)) this.refused = true;
        throw error;
      }
    })();
    this.last = mine;
    return mine;
  }
}

/** How many channels a camera has (FR-5.5): attributes.cgi's
 *  System/Limit/MaxChannel. Some answers arrive as the XML text itself; without
 *  the attribute, the number of video sources counts. */
export function channelCount(attributes: unknown, videoSources: number): number {
  const tag = typeof attributes === 'string' ? /<attribute\b[^>]*\bname="MaxChannel"[^>]*>/i.exec(attributes)?.[0] : undefined;
  const value = tag === undefined ? (attributes as { MaxChannel?: unknown } | null | undefined)?.MaxChannel : /\bvalue="(\d+)"/i.exec(tag)?.[1];
  const count = Number(value);
  // Also a limit against a broken answer.
  return Number.isInteger(count) && count > 0 ? Math.min(count, 64) : videoSources;
}
