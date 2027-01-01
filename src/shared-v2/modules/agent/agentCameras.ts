// The cameras that a request to an AI is about (docs/ai-requests/ FR-3): the tiles of
// the multi-camera view while it is open, else the selected player.

import { pictureSourceOf, type PictureSource } from '../analysis/pictureSource';
import { state } from '../state';
import { objectsNow, type SentObject } from './observations';

export interface AskedCamera {
  /** Address and channel. */
  id: string;
  host: string;
  name: string;
  source: PictureSource;
  /** Null when the camera is not analyzed now. */
  objects: SentObject[] | null;
  /** As it was when it was asked about. */
  picture: HTMLCanvasElement;
}

interface Tile { readonly player: any; readonly name: string; readonly host: string }

const MAX_SIDE = 1280;
const JPEG_QUALITY = 0.8;

let tilesOf: () => readonly Tile[] = () => [];
export const setViewTiles = (tiles: () => readonly Tile[]): void => { tilesOf = tiles; };

function copyOf(source: PictureSource, maxSide: number): HTMLCanvasElement {
  const [width, height] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.width, source.height];
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.round(width * scale), Math.round(height * scale)];
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

type Shown = Omit<AskedCamera, 'objects' | 'picture'>;

/** Those that show a picture now. */
export function shownCameras(): Shown[] {
  const tiles = tilesOf();
  const player = state.getSelectedPlayer() as any;
  const host = String(player?.hostname ?? '');
  const channel = Number(player?.channel) || 1;
  const shown = tiles.length > 0 ? tiles.map((tile) => ({ id: `${tile.host}/1`, host: tile.host, name: tile.name, player: tile.player }))
    : host === '' ? [] : [{ id: `${host}/${channel}`, host, name: channel > 1 ? `${host} / ${channel}` : host, player }];
  return shown.flatMap(({ player: of, ...camera }) => {
    const source = pictureSourceOf(of);
    return source === null || of?.fisheye ? [] : [{ ...camera, source }];
  });
}

export const camerasNow = (): AskedCamera[] => shownCameras().map((camera) => ({ ...camera, objects: objectsNow(camera.id), picture: copyOf(camera.source, MAX_SIDE) }));

/** Base64 of a JPEG. */
export function jpegOf(picture: HTMLCanvasElement, maxSide = MAX_SIDE): string {
  return (Math.max(picture.width, picture.height) > maxSide ? copyOf(picture, maxSide) : picture).toDataURL('image/jpeg', JPEG_QUALITY).split(',')[1];
}

/** A, B, ... Z, then numbers: how a request can name a camera. */
export const letterOf = (index: number): string => (index < 26 ? String.fromCharCode(65 + index) : String(index + 1));
