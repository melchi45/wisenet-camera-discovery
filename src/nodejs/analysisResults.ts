'use strict';

// Results of the extension's video analysis for AI apps (docs/mcp-server.md,
// ROADMAP F61), in a file of the user, because an MCP server is another process.
// The native host writes it while the page analyzes, about once a second, only
// with the setting on; mcpServer.ts reads it. Text and numbers, no picture.

const fs = require('fs');
const path = require('path');
const { dataFolder, writePrivate } = require('./localServerFile');

/** A camera that was not analyzed for this long is not told any more. */
const CAMERA_AGE_MS = 60 * 1000;
const EVENT_AGE_MS = 60 * 60 * 1000;
const MAX_CAMERAS = 64;
const MAX_OBJECTS = 200;
const MAX_EVENTS = 200;

/** Parts of the picture, 0 to 1, from the top left corner. */
export type SeenObject = { type: string; confidence: number; x: number; y: number; width: number; height: number };
export type AnalyzedCamera = { address: string; channel: number; seenAt: string; counts: Record<string, number>; objects: SeenObject[] };
/** A rule of a zone or line was met. */
export type AnalysisEvent = { time: string; address: string; rule: string; kind: string; object: string; confidence: number };
export type AnalysisResults = { cameras: AnalyzedCamera[]; events: AnalysisEvent[] };

// A person typed the names of rules, and they go to an AI app.
const clean = (value: unknown): string => String(value ?? '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, 100);
const word = (value: unknown): string => (/^[a-z]{1,20}$/i.test(String(value)) ? String(value) : 'unknown');
const part = (value: unknown): number => Math.round(Math.min(1, Math.max(0, Number(value) || 0)) * 1000) / 1000;
const timeOf = (value: unknown): string | null => (Number.isNaN(Date.parse(String(value))) ? null : new Date(String(value)).toISOString());

/** Only the fields that are meant for it, whatever the page sent. null: no result. */
function toCamera(raw: any): AnalyzedCamera | null {
  const seenAt = timeOf(raw?.seenAt);
  const address = clean(raw?.address);
  if (seenAt === null || address === '' || !Array.isArray(raw.objects)) return null;
  const counts: Record<string, number> = {};
  for (const one of raw.objects.slice(0, 10000)) counts[word(one?.type)] = (counts[word(one?.type)] ?? 0) + 1;
  const objects = raw.objects.slice(0, MAX_OBJECTS).map((one: any): SeenObject => (
    { type: word(one?.type), confidence: part(one?.confidence), x: part(one?.x), y: part(one?.y), width: part(one?.width), height: part(one?.height) }));
  return { address, channel: Number.isInteger(raw.channel) && raw.channel > 0 ? raw.channel : 1, seenAt, counts, objects };
}

function toEvent(raw: any): AnalysisEvent | null {
  const time = timeOf(raw?.time);
  const address = clean(raw?.address);
  return time === null || address === '' ? null
    : { time, address, rule: clean(raw.rule), kind: word(raw.kind), object: word(raw.object), confidence: part(raw.confidence) };
}

const defaultFile = (): string => path.join(dataFolder(), 'analysis-results.json');

/** null: there is no file, so nothing was shared. Events oldest first. */
function readAnalysis(file = defaultFile(), now = Date.now()): AnalysisResults | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const { cameras, events } = JSON.parse(text);
    return {
      cameras: cameras.filter(({ seenAt }: AnalyzedCamera) => now - Date.parse(seenAt) <= CAMERA_AGE_MS),
      events: events.filter(({ time }: AnalysisEvent) => now - Date.parse(time) <= EVENT_AGE_MS),
    };
  } catch {
    return { cameras: [], events: [] };
  }
}

/** Adds what the page tells: the last result of a camera, met rules, or both. Throws when the file cannot be written. */
function saveAnalysis(raw: any, file = defaultFile()): void {
  const kept = readAnalysis(file) ?? { cameras: [], events: [] };
  const list = (value: unknown): any[] => (Array.isArray(value) ? value.slice(0, MAX_EVENTS) : []);
  const added = list(raw?.cameras).map(toCamera).filter((camera) => camera !== null);
  const keyOf = ({ address, channel }: AnalyzedCamera): string => `${address}/${channel}`;
  const cameras = new Map<string, AnalyzedCamera>([...kept.cameras, ...added].map((camera) => [keyOf(camera), camera]));
  const events = [...kept.events, ...list(raw?.events).map(toEvent).filter((event) => event !== null)];
  writePrivate(file, JSON.stringify({ cameras: [...cameras.values()].slice(-MAX_CAMERAS), events: events.slice(-MAX_EVENTS) }));
}

function clearAnalysis(file = defaultFile()): void {
  fs.rmSync(file, { force: true });
}

module.exports = { readAnalysis, saveAnalysis, clearAnalysis };
