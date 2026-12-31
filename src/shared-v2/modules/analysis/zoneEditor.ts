// Video analysis: drawing a zone or a line with the mouse, over the video.

import { MAX_POINTS } from './rules';
import type { Point } from './tracker';

const NAMESPACE = 'http://www.w3.org/2000/svg';
/** Two clicks this near are one: a double-click also sends its clicks. */
const SAME_POINT = 0.01;

let cancelCurrent: (() => void) | null = null;

export function cancelDrawing(): void {
  cancelCurrent?.();
}

/** `source`: the player's <video> or <canvas>. `done` gets null when cancelled. */
export function draw(source: HTMLElement, width: number, height: number, isLine: boolean, done: (points: Point[] | null) => void): void {
  cancelDrawing();
  const layer = document.createElementNS(NAMESPACE, 'svg');
  layer.setAttribute('class', 'analysis-overlay analysis-editor');
  layer.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const points: Point[] = [];
  let pointer: Point | null = null;

  const render = (): void => {
    const shown = pointer === null ? points : [...points, pointer];
    const shape = document.createElementNS(NAMESPACE, 'polyline');
    shape.setAttribute('points', shown.map(({ x, y }) => `${x * width},${y * height}`).join(' '));
    shape.setAttribute('stroke-width', String(Math.max(2, height / 200)));
    layer.replaceChildren(shape, ...points.map(({ x, y }) => {
      const corner = document.createElementNS(NAMESPACE, 'circle');
      corner.setAttribute('cx', String(x * width));
      corner.setAttribute('cy', String(y * height));
      corner.setAttribute('r', String(Math.max(4, height / 90)));
      return corner;
    }));
  };
  const finish = (result: Point[] | null): void => {
    cancelCurrent = null;
    layer.remove();
    window.removeEventListener('keydown', onKey, true);
    done(result);
  };
  const isComplete = (): boolean => points.length >= (isLine ? 2 : 3);
  // The matrix knows the fit into the element and the player's digital zoom.
  const pointOf = (event: MouseEvent): Point | null => {
    const matrix = layer.getScreenCTM();
    if (matrix === null) return null;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: Math.min(1, Math.max(0, x / width)), y: Math.min(1, Math.max(0, y / height)) };
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') finish(null);
    else if (isComplete()) finish(points);
  };

  // The player's own click, drag and menu must not see these.
  for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu']) layer.addEventListener(type, (event) => event.stopPropagation());
  layer.addEventListener('mousemove', (event) => {
    event.stopPropagation();
    pointer = pointOf(event);
    render();
  });
  layer.addEventListener('click', (event) => {
    event.stopPropagation();
    const point = pointOf(event);
    if (point === null) return;
    const last = points[points.length - 1];
    if (last !== undefined && Math.hypot(last.x - point.x, last.y - point.y) < SAME_POINT) return;
    points.push(point);
    render();
    if (isLine ? points.length === 2 : points.length === MAX_POINTS) finish(points);
  });
  layer.addEventListener('dblclick', (event) => {
    event.stopPropagation();
    if (isComplete()) finish(points);
  });
  window.addEventListener('keydown', onKey, true);
  cancelCurrent = () => finish(null);
  source.parentElement?.append(layer);
  render();
}
