// "Pixel density" in the Tools tab -- SRS FR-6.17 (ROADMAP F54).

import { onLocaleChanged, t } from '../../component/i18n/i18n';
import { pictureSourceOf } from './analysis/pictureSource';
import { cancelDrawing, draw } from './analysis/zoneEditor';
import { DENSITY_LEVELS, KNOWN_LENGTHS, parseLength, pixelDensity } from './pixelDensity';
import { subscribePlayerEvent } from './playerEventHub';
import { state } from './state';

declare var RTSPOverWebSocketPlayState: { STOPPED: number };

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let message: () => string = () => '';
/** What the line or the result belongs to. */
let measuredOn: unknown = null;
let measured: { density: number; width: number; height: number } | null = null;

function render(): void {
  const table = byId<HTMLTableElement>('density_table');
  table.hidden = measured === null;
  if (measured !== null) {
    const { density } = measured;
    table.tBodies[0].replaceChildren(...DENSITY_LEVELS.map(({ name, needed }) => {
      const row = document.createElement('tr');
      const isEnough = density >= needed;
      row.dataset.enough = String(isEnough);
      for (const text of [t(`density.${name}`), String(needed), isEnough ? `✓ ${t('density.enough')}` : `✕ ${t('density.notEnough')}`]) row.insertCell().textContent = text;
      return row;
    }));
  }
  byId('density_message').textContent = message();
}

function tell(text: () => string, result: typeof measured = null): void {
  message = text;
  measured = result;
  render();
}

function measure(): void {
  cancelDrawing();
  const length = parseLength(byId<HTMLInputElement>('density_length').value);
  if (length === null) return tell(() => t('density.badLength'));
  const player = state.getSelectedPlayer() as any;
  const source = pictureSourceOf(player);
  if (source === null) return tell(() => t('analysis.ruleNoVideo'));
  const [width, height] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.width, source.height];
  if (player.fisheye) return tell(() => t('analysis.fisheye')); // a meter has another length everywhere
  measuredOn = player;
  tell(() => t('density.draw'));
  draw(source, width, height, true, (points) => {
    if (points === null) return tell(() => '');
    const density = pixelDensity(points[0], points[1], width, height, length);
    if (density === null) return tell(() => t('density.short'));
    tell(() => t('density.result', { density: Math.round(density), mm: (1000 / density).toFixed(1), width, height }), { density, width, height });
  });
}

export function setupPixelDensity(): void {
  const length = byId<HTMLInputElement>('density_length');
  const object = byId<HTMLSelectElement>('density_object');
  const use = (): void => {
    const known = KNOWN_LENGTHS[object.value as keyof typeof KNOWN_LENGTHS];
    if (known !== undefined) length.value = String(known);
  };
  object.addEventListener('change', () => {
    use();
    if (object.value === 'own') length.focus();
  });
  length.addEventListener('input', () => { object.value = 'own'; });
  use();
  byId('density_measure').addEventListener('click', measure);
  subscribePlayerEvent('statechange', ({ target, detail }) => { // the next picture may be of another camera or size
    if (target !== measuredOn || detail?.readyState !== RTSPOverWebSocketPlayState.STOPPED) return;
    if (measured === null) cancelDrawing();
    measuredOn = null;
    tell(() => '');
  });
  onLocaleChanged(render);
}
