// Video analysis: the boxes over the picture. An SVG with the picture's own
// size as its viewBox: by default it is fitted into its element as the player
// fits the picture (`object-fit: contain`), so no position is calculated here.

import { t } from '../../../component/i18n/i18n';
import type { Detection } from './detections';
import { isLine, type Rule } from './rules';

const NAMESPACE = 'http://www.w3.org/2000/svg';
const COLORS: Partial<Record<Detection['className'], string>> = { person: '#22c55e', car: '#38bdf8', truck: '#38bdf8', bus: '#38bdf8', motorcycle: '#38bdf8', bicycle: '#38bdf8' };
const OTHER_COLOR = '#facc15';

function element(name: string, attributes: Record<string, string | number>): SVGElement {
  const created = document.createElementNS(NAMESPACE, name);
  Object.entries(attributes).forEach(([key, value]) => created.setAttribute(key, String(value)));
  return created;
}

function shapesOf(rule: Rule, width: number, height: number, line: number, text: number): SVGElement[] {
  const corners = rule.points.map(({ x, y }) => [x * width, y * height]);
  const shape = element(isLine(rule) ? 'polyline' : 'polygon', { class: 'analysis-rule-shape', points: corners.map((corner) => corner.join()).join(' '), 'stroke-width': line });
  const label = element('text', { x: corners[0][0], y: Math.max(text, corners[0][1] - text * 0.4), 'font-size': text, class: 'analysis-rule-name' });
  label.textContent = rule.name;
  if (!isLine(rule)) return [shape, label];
  // The arrow that "with" and "against" are about, from the middle of the line.
  const [[ax, ay], [bx, by]] = corners;
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
  const [mx, my, size] = [(ax + bx) / 2, (ay + by) / 2, text * 1.5];
  const [tx, ty] = [mx + nx * size, my + ny * size];
  const wing = (side: number): string => `${tx - nx * size * 0.4 + side * ny * size * 0.3},${ty - ny * size * 0.4 - side * nx * size * 0.3}`;
  return [shape, element('polyline', { class: 'analysis-rule-shape', points: `${mx},${my} ${tx},${ty} ${wing(1)} ${tx},${ty} ${wing(-1)}`, 'stroke-width': line }), label];
}

/** The drawing over one player. */
export class BoxOverlay {
  private overlay: SVGSVGElement | null = null;

  /** `source`: the player's <video> or <canvas>. Its parent is what digital zoom moves. */
  draw(source: HTMLElement, width: number, height: number, detections: readonly Detection[], rules: readonly Rule[], onlyColor?: string): void {
    const parent = source.parentElement;
    if (parent === null) return;
    const overlay = this.overlay ??= element('svg', { class: 'analysis-overlay', 'aria-hidden': 'true' }) as SVGSVGElement;
    if (overlay.parentElement !== parent) parent.append(overlay);
    overlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const line = Math.max(2, height / 300);
    const text = Math.max(12, height / 36);
    overlay.replaceChildren(...rules.flatMap((rule) => shapesOf(rule, width, height, line, text)), ...detections.flatMap((detection) => {
      const [x, y] = [detection.x * width, detection.y * height];
      const color = onlyColor ?? COLORS[detection.className] ?? OTHER_COLOR;
      const label = element('text', { x, y: y > text * 1.3 ? y - text * 0.3 : y + text, fill: color, 'font-size': text });
      label.textContent = `${t(`analysis.${detection.className}`)} ${Math.round(detection.confidence * 100)}%`;
      return [element('rect', { x, y, width: detection.width * width, height: detection.height * height, stroke: color, 'stroke-width': line, fill: 'none' }), label];
    }));
  }

  remove(): void {
    this.overlay?.remove();
    this.overlay = null;
  }
}
