// Video analysis: the list of zones and lines of the selected camera.

import { onLocaleChanged, t } from '../../../component/i18n/i18n';
import { state } from '../state';
import {
  clampLimit, formatPoints, isLine, LINE_KINDS, MAX_RULES, OBJECTS, parsePoints, parseRules, RULES_KEY, ZONE_KINDS,
  type Rule, type RuleKind, type RuleObject,
} from './rules';
import { cancelDrawing, draw } from './zoneEditor';

type Picture = { source: HTMLElement; width: number; height: number } | null;

let all: Record<string, Rule[]> = {};
let shownCamera: string | null = null;
let onChange: () => void = () => {};
let getPicture: () => Picture = () => null;

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const showMessage = (text: string): void => { byId('analysis_rules_message').textContent = text; };

/** As for the bookmarks: address and channel. '' without a camera. */
export function selectedCamera(): string {
  const player = state.getSelectedPlayer() as any;
  return player?.hostname ? `${player.hostname}/${player.channel ?? '1'}` : '';
}

const NO_RULES: readonly Rule[] = [];
/** The same array until the rules change: multiViewAnalysis.ts starts to follow again with another one. */
export const rulesOf = (camera: string): readonly Rule[] => all[camera] ?? NO_RULES;

function store(camera: string, rules: Rule[]): void {
  all = { ...all, [camera]: rules };
  if (rules.length === 0) delete all[camera];
  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(all));
    showMessage('');
  } catch {
    showMessage(t('saved.storageFailed'));
  }
  onChange();
}

const change = (camera: string, id: string, values: Partial<Rule>): void =>
  store(camera, rulesOf(camera).map((rule) => (rule.id === id ? { ...rule, ...values } : rule)));

function select<T extends string>(label: string, options: readonly T[], textOf: (option: T) => string, value: T, onPick: (value: T) => void): HTMLSelectElement {
  const list = document.createElement('select');
  list.setAttribute('aria-label', label);
  list.append(...options.map((option) => new Option(textOf(option), option, false, option === value)));
  list.addEventListener('change', () => onPick(list.value as T));
  return list;
}

function input(label: string, type: string, value: string): HTMLInputElement {
  const field = document.createElement('input');
  field.type = type;
  field.value = value;
  field.title = label;
  field.setAttribute('aria-label', label);
  return field;
}

function rowOf(camera: string, rule: Rule): HTMLElement {
  const row = document.createElement('div');
  row.className = 'analysis-rule';
  const name = input(t('analysis.ruleName'), 'text', rule.name);
  name.maxLength = 60;
  name.addEventListener('change', () => change(camera, rule.id, { name: name.value.trim() || rule.name }));
  const limit = input(t('analysis.ruleLimit'), 'number', String(rule.limit));
  [limit.min, limit.max] = [rule.kind === 'count' ? '0' : '1', '3600'];
  limit.hidden = rule.kind !== 'stay' && rule.kind !== 'count';
  limit.addEventListener('change', () => {
    limit.value = String(clampLimit(rule.kind, limit.value));
    change(camera, rule.id, { limit: Number(limit.value) });
  });
  const kind = select<RuleKind>(t('analysis.rule'), isLine(rule) ? LINE_KINDS : ZONE_KINDS, (option) => t(`analysis.rule_${option}`), rule.kind, (picked) => {
    change(camera, rule.id, { kind: picked, limit: picked === 'stay' ? 10 : picked === 'count' ? 5 : 1 });
    render(); // the limit comes or goes
    byId('analysis_rules').querySelector<HTMLElement>(`[data-rule="${rule.id}"] select`)?.focus();
  });
  const object = select<RuleObject>(t('analysis.ruleObject'), OBJECTS, (option) => t(`analysis.${option}`), rule.object, (picked) => change(camera, rule.id, { object: picked }));
  const points = input(t('analysis.rulePoints'), 'text', formatPoints(rule.points));
  points.className = 'analysis-rule-points';
  points.addEventListener('change', () => {
    const typed = parsePoints(points.value, isLine(rule));
    if (typed === null) {
      showMessage(t('analysis.rulePoints'));
      points.setAttribute('aria-invalid', 'true');
      return;
    }
    points.removeAttribute('aria-invalid');
    change(camera, rule.id, { points: typed });
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = t('bookmark.delete');
  remove.addEventListener('click', () => {
    store(camera, rulesOf(camera).filter(({ id }) => id !== rule.id));
    render();
  });
  row.dataset.rule = rule.id;
  row.append(name, kind, limit, object, points, remove);
  return row;
}

function render(): void {
  const camera = selectedCamera();
  shownCamera = camera;
  const rules = rulesOf(camera);
  byId('analysis_rules').replaceChildren(...rules.map((rule) => rowOf(camera, rule)));
  for (const id of ['analysis_draw_zone', 'analysis_draw_line']) byId<HTMLButtonElement>(id).disabled = rules.length >= MAX_RULES;
}

/** Shows the rules of another camera when it was selected. */
export function syncRulesPanel(): void {
  if (selectedCamera() === shownCamera) return;
  cancelDrawing();
  showMessage('');
  render();
}

function startDrawing(line: boolean): void {
  syncRulesPanel();
  const camera = selectedCamera();
  const picture = getPicture();
  if (picture === null || camera === '') {
    showMessage(t('analysis.ruleNoVideo'));
    return;
  }
  draw(picture.source, picture.width, picture.height, line, (points) => {
    showMessage('');
    if (points === null) return;
    const rules = rulesOf(camera);
    const number = rules.filter((rule) => isLine(rule) === line).length + 1;
    store(camera, [...rules, {
      id: crypto.randomUUID(), name: t(line ? 'analysis.lineName' : 'analysis.zoneName', { number }), kind: line ? 'cross' : 'enter', object: 'any', limit: 1, points,
    }]);
    render();
  });
  showMessage(t(line ? 'analysis.drawLineHint' : 'analysis.drawZoneHint'));
}

export function setupRulesPanel(picture: () => Picture, changed: () => void): void {
  try { all = parseRules(localStorage.getItem(RULES_KEY)); } catch { /* storage blocked */ }
  getPicture = picture;
  onChange = changed;
  byId('analysis_draw_zone').addEventListener('click', () => startDrawing(false));
  byId('analysis_draw_line').addEventListener('click', () => startDrawing(true));
  byId('control_tab_tools_button').addEventListener('click', syncRulesPanel);
  onLocaleChanged(render);
  render();
}
