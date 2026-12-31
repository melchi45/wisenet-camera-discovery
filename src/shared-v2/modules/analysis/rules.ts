// Video analysis: zones, lines and their rules (docs/video-analysis/SRS.md FR-3).
// DOM-free. Points are parts of the picture, 0 to 1.

import { CLASS_NAMES, type ClassName, type Detection } from './detections';
import type { Point, Track } from './tracker';

export const RULES_KEY = 'wisenet-analysis-rules';
export const MAX_RULES = 20;
export const MAX_POINTS = 12;

export const ZONE_KINDS = ['enter', 'stay', 'count'] as const;
export const LINE_KINDS = ['cross', 'crossWith', 'crossAgainst'] as const;
export type RuleKind = (typeof ZONE_KINDS)[number] | (typeof LINE_KINDS)[number];
export const OBJECTS = ['any', 'vehicle', ...CLASS_NAMES] as const;
export type RuleObject = (typeof OBJECTS)[number];

export interface Rule {
  id: string;
  name: string;
  kind: RuleKind;
  object: RuleObject;
  /** Seconds for 'stay', objects for 'count'; else not used. */
  limit: number;
  /** A zone has 3 or more, a line 2. */
  points: Point[];
}
export interface RuleEvent { rule: Rule; detection: Detection }

const VEHICLES: readonly ClassName[] = ['car', 'motorcycle', 'bus', 'truck'];

export const isLine = (rule: Pick<Rule, 'kind'>): boolean => (LINE_KINDS as readonly string[]).includes(rule.kind);

/** `null` when it is no zone or line. */
export function checkPoints(points: unknown, line: boolean): Point[] | null {
  if (!Array.isArray(points) || (line ? points.length !== 2 : points.length < 3 || points.length > MAX_POINTS)) return null;
  if (!points.every((point) => [point?.x, point?.y].every((value) => typeof value === 'number' && value >= 0 && value <= 1))) return null;
  return points.map(({ x, y }) => ({ x, y }));
}

/** As typed: "10,20 50,20 50,80", in percent. */
export function parsePoints(text: string, line: boolean): Point[] | null {
  const pairs = text.trim().split(/[\s;]+/).map((pair) => /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(pair));
  return pairs.includes(null) ? null : checkPoints(pairs.map((pair) => ({ x: Number(pair![1]) / 100, y: Number(pair![2]) / 100 })), line);
}

const percent = (value: number): string => String(Math.round(value * 1000) / 10);
export const formatPoints = (points: readonly Point[]): string => points.map(({ x, y }) => `${percent(x)},${percent(y)}`).join(' ');

export function clampLimit(kind: RuleKind, value: unknown): number {
  const number = Math.round(Number(value));
  const least = kind === 'count' ? 0 : 1;
  return Number.isFinite(number) ? Math.min(3600, Math.max(least, number)) : least;
}

/** Rules per camera. What doesn't fit is left out. */
export function parseRules(stored: string | null): Record<string, Rule[]> {
  let told: any = null;
  try { told = JSON.parse(stored ?? 'null'); } catch { /* damaged */ }
  if (told === null || typeof told !== 'object' || Array.isArray(told)) return {};
  return Object.fromEntries(Object.entries(told).filter(([, rules]) => Array.isArray(rules)).map(([camera, rules]) => [
    camera,
    (rules as any[]).flatMap((rule): Rule[] => {
      if (![...ZONE_KINDS, ...LINE_KINDS].includes(rule?.kind) || !OBJECTS.includes(rule.object) || typeof rule.id !== 'string') return [];
      const points = checkPoints(rule.points, isLine(rule));
      return points === null ? [] : [{ id: rule.id, name: String(rule.name ?? '').slice(0, 60), kind: rule.kind, object: rule.object, limit: clampLimit(rule.kind, rule.limit), points }];
    }).slice(0, MAX_RULES),
  ]));
}

/** The chosen classes, and those that only a rule asks for. */
export function classesToFind(chosen: readonly ClassName[], rules: readonly Rule[]): ClassName[] {
  const asked = rules.flatMap(({ object }) => (object === 'any' ? [] : object === 'vehicle' ? VEHICLES : [object]));
  return CLASS_NAMES.filter((name) => chosen.includes(name) || asked.includes(name));
}

export function isInside({ x, y }: Point, zone: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = zone.length - 1; i < zone.length; j = i++) {
    const [a, b] = [zone[i], zone[j]];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Above 0 on the side that the arrow of the line points to. */
const sideOf = (point: Point, [a, b]: readonly Point[]): number => (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);

/** 1 with the arrow, -1 against it, 0 when the way doesn't cross the line. */
export function crossing(from: Point, to: Point, line: readonly Point[]): number {
  const [before, after] = [sideOf(from, line), sideOf(to, line)];
  if (before > 0 === after > 0) return 0;
  const way = [from, to];
  if (sideOf(line[0], way) > 0 === sideOf(line[1], way) > 0) return 0; // passes beside the line's end
  return after > before ? 1 : -1;
}

/** An object at an edge goes in and out: the same one is told again only after this. */
const PAUSE_S = 10;
/** What is in a zone when the analysis starts did not enter it. */
const START_S = 2;
/** 'count' must be true for this long, since boxes come and go. */
const COUNT_S = 1;

interface RuleState {
  /** By track. `since`: in the zone; `told`: last event. */
  tracks: Map<number, { since: number | null; told: number }>;
  overSince: number | null;
  isTold: boolean;
  toldAt: number;
}

/** Follows the rules of one camera from picture to picture. */
export class RuleWatch {
  private readonly states = new Map<string, RuleState>();
  private started: number | null = null;

  constructor(private readonly rules: readonly Rule[]) {}

  /** `time` in seconds of the video, as for the tracker. */
  update(tracks: readonly Track[], time: number, chosen: readonly ClassName[]): RuleEvent[] {
    this.started ??= time;
    const isStarting = time - this.started < START_S;
    return this.rules.flatMap((rule) => {
      const names = classesToFind([], [rule]);
      const wanted = tracks.filter((track) => track.isSure && (rule.object === 'any' ? chosen : names).includes(track.detection.className));
      let state = this.states.get(rule.id);
      if (state === undefined) this.states.set(rule.id, state = { tracks: new Map(), overSince: null, isTold: false, toldAt: -Infinity });
      const ids = new Set(tracks.map(({ id }) => id));
      for (const id of state.tracks.keys()) if (!ids.has(id)) state.tracks.delete(id);
      return rule.kind === 'count' ? this.count(rule, state, wanted, time) : wanted.flatMap((track) => this.follow(rule, state, track, time, isStarting));
    });
  }

  private follow(rule: Rule, state: RuleState, track: Track, time: number, isStarting: boolean): RuleEvent[] {
    if (!track.isSeen) return [];
    let known = state.tracks.get(track.id);
    if (known === undefined) state.tracks.set(track.id, known = { since: null, told: -Infinity });
    const tell = (): RuleEvent[] => {
      if (time - known.told < PAUSE_S) return [];
      known.told = time;
      return [{ rule, detection: track.detection }];
    };
    if (isLine(rule)) {
      const way = track.before === null ? 0 : crossing(track.before, track.at, rule.points);
      return way === 0 || (rule.kind === 'crossWith' && way < 0) || (rule.kind === 'crossAgainst' && way > 0) ? [] : tell();
    }
    if (!isInside(track.at, rule.points)) {
      known.since = null;
      return [];
    }
    const isNew = known.since === null;
    known.since ??= time;
    if (rule.kind === 'enter') return isNew && !isStarting ? tell() : [];
    if (time - known.since < rule.limit) return [];
    known.since = Infinity; // once per stay
    return tell();
  }

  private count(rule: Rule, state: RuleState, wanted: readonly Track[], time: number): RuleEvent[] {
    // Also those that are lost for a moment.
    const inside = wanted.filter(({ at }) => isInside(at, rule.points));
    if (inside.length <= rule.limit) {
      state.overSince = null;
      state.isTold = false;
      return [];
    }
    state.overSince ??= time;
    if (state.isTold || time - state.overSince < COUNT_S || time - state.toldAt < PAUSE_S) return [];
    state.isTold = true;
    state.toldAt = time;
    return [{ rule, detection: inside[0].detection }];
  }
}
