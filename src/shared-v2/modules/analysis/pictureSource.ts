// Video analysis: where the picture of a player is.

declare var RTSPOverWebSocketPlayState: { STOPPED: number };

export type PictureSource = HTMLVideoElement | HTMLCanvasElement;

/** The picture of a player, or null while it shows none. */
export function pictureSourceOf(player: any): PictureSource | null {
  if (!player || player.readyState === RTSPOverWebSocketPlayState.STOPPED) return null;
  const video = player.querySelector('video') as HTMLVideoElement | null;
  if (video !== null) return video.readyState >= 2 && video.videoWidth > 0 ? video : null;
  const canvas = player.querySelector('canvas:not(.fisheye-dewarp-view)') as HTMLCanvasElement | null;
  return canvas !== null && canvas.width > 0 && canvas.height > 0 ? canvas : null;
}
