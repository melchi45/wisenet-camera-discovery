// Multi-camera view -- SRS FR-2.18 (ROADMAP F5). DOM-free rules;
// multiViewDialog.ts has the dialog and the players.

/** 2x2. */
export const TILE_COUNT = 4;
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

/** The largest picture that is not wider than a tile, otherwise the smallest
 *  one. For the same size H.264, then H.265, then MJPEG. */
export function pickTileProfile(profiles: StreamProfile[]): StreamProfile | undefined {
  const size = (profile: StreamProfile): number[] => /^(\d+)x(\d+)$/i.exec(profile.Resolution ?? '')?.slice(1).map(Number) ?? [];
  const area = (profile: StreamProfile): number => size(profile)[0] * size(profile)[1];
  const codec = (profile: StreamProfile): number => {
    const index = ['H264', 'H265'].indexOf(String(profile.EncodingType).replace('.', '').toUpperCase());
    return index === -1 ? 2 : index;
  };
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

/** How many channels a camera has (FR-5.4): attributes.cgi's
 *  System/Limit/MaxChannel. Some answers arrive as the XML text itself; without
 *  the attribute, the number of video sources counts. */
export function channelCount(attributes: unknown, videoSources: number): number {
  const tag = typeof attributes === 'string' ? /<attribute\b[^>]*\bname="MaxChannel"[^>]*>/i.exec(attributes)?.[0] : undefined;
  const value = tag === undefined ? (attributes as { MaxChannel?: unknown } | null | undefined)?.MaxChannel : /\bvalue="(\d+)"/i.exec(tag)?.[1];
  const count = Number(value);
  // Also a limit against a broken answer: each channel becomes a checkbox.
  return Number.isInteger(count) && count > 0 ? Math.min(count, 64) : videoSources;
}
