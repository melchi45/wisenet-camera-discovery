// Video analysis: what it finds, for AI apps over MCP (docs/mcp-server.md,
// ROADMAP F61). Only with the setting of checkSharingSettings.ts on, about once a
// second for each camera, as text and numbers. Extension only.

import { NativeHttp } from '../nativeHttp';
import type { Detection } from './detections';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

export const ANALYSIS_SHARING_KEY = 'shareAnalysis';
const PERIOD_MS = 1000;
/** The native host ends after this long without a result. */
const IDLE_MS = 10000;

let isOn = false;
let http: NativeHttp | null = null;
let idle = 0;
const lastSent = new Map<string, number>();

function send(results: object): void {
  http ??= new NativeHttp();
  const used = http;
  const close = (): void => {
    used.close();
    if (http === used) http = null;
  };
  window.clearTimeout(idle);
  idle = window.setTimeout(close, IDLE_MS);
  // A result that is lost is followed by another one.
  used.saveAnalysis(results).catch(close);
}

export function shareFound(address: string, channel: number, detections: readonly Detection[]): void {
  const key = `${address}/${channel}`;
  const now = performance.now();
  if (!isOn || address === '' || now - (lastSent.get(key) ?? -Infinity) < PERIOD_MS) return;
  lastSent.set(key, now);
  const objects = detections.map(({ className, ...box }) => ({ type: className, ...box }));
  send({ cameras: [{ address, channel, seenAt: new Date().toISOString(), objects }] });
}

export function shareRule(address: string, { rule, kind, object, confidence }: { rule: string; kind: string; object: string; confidence: number }): void {
  if (isOn && address !== '') send({ events: [{ time: new Date().toISOString(), address, rule, kind, object, confidence }] });
}

export function setupAnalysisSharing(): void {
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || typeof chrome === 'undefined' || !chrome.storage?.local) return;
  chrome.storage.local.get({ [ANALYSIS_SHARING_KEY]: false }, (data: any) => { isOn = data?.[ANALYSIS_SHARING_KEY] === true; });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName !== 'local' || !(ANALYSIS_SHARING_KEY in changes)) return;
    isOn = changes[ANALYSIS_SHARING_KEY].newValue === true;
    // The settings delete the file with a host of their own; a result on its way here would write it again.
    if (!isOn) void http?.clearAnalysis().catch(() => {});
  });
}
