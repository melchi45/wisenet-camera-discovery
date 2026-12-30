// Video analysis: the boxes over the picture. An SVG with the picture's own
// size as its viewBox: by default it is fitted into its element as the player
// fits the picture (`object-fit: contain`), so no position is calculated here.

import { t } from '../../../component/i18n/i18n';
import type { Detection } from './detections';

const NAMESPACE = 'http://www.w3.org/2000/svg';
const COLORS: Partial<Record<Detection['className'], string>> = { person: '#22c55e', car: '#38bdf8', truck: '#38bdf8', bus: '#38bdf8', motorcycle: '#38bdf8', bicycle: '#38bdf8' };
const OTHER_COLOR = '#facc15';

let overlay: SVGSVGElement | null = null;

function element(name: string, attributes: Record<string, string | number>): SVGElement {
  const created = document.createElementNS(NAMESPACE, name);
  Object.entries(attributes).forEach(([key, value]) => created.setAttribute(key, String(value)));
  return created;
}

/** `source`: the player's <video> or <canvas>. Its parent is what digital zoom moves. */
export function drawBoxes(source: HTMLElement, width: number, height: number, detections: readonly Detection[]): void {
  const parent = source.parentElement;
  if (parent === null) return;
  if (overlay === null) {
    overlay = element('svg', { class: 'analysis-overlay', 'aria-hidden': 'true' }) as SVGSVGElement;
  }
  if (overlay.parentElement !== parent) parent.append(overlay);
  overlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const line = Math.max(2, height / 300);
  const text = Math.max(12, height / 36);
  overlay.replaceChildren(...detections.flatMap((detection) => {
    const [x, y] = [detection.x * width, detection.y * height];
    const color = COLORS[detection.className] ?? OTHER_COLOR;
    const label = element('text', { x, y: y > text * 1.3 ? y - text * 0.3 : y + text, fill: color, 'font-size': text });
    label.textContent = `${t(`analysis.${detection.className}`)} ${Math.round(detection.confidence * 100)}%`;
    return [element('rect', { x, y, width: detection.width * width, height: detection.height * height, stroke: color, 'stroke-width': line, fill: 'none' }), label];
  }));
}

export function removeBoxes(): void {
  overlay?.remove();
  overlay = null;
}
