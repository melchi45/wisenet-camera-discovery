// Video analysis: a met rule goes into the event history and, with the popups of
// ONVIF events switched on, over the video.

import { getOnvifToastSettings } from '../../../component/settings-dashboard/settings-dashboard';
import { t } from '../../../component/i18n/i18n';
import { addOnvifHistoryEntry } from '../onvifEventHistory';
import { showEventToast } from '../onvifEventToast';
import { subscribePlayerEvent } from '../playerEventHub';
import { noteRuleEvent } from '../recording/recordingControl';
import { state } from '../state';
import { shareRule } from './analysisSharing';
import type { RuleEvent } from './rules';
import { noteSeenRule } from './seenStore';

/** The camera's time of the picture, from the player's last event. */
let pictureTime: { player: unknown; at: Date; heard: number } | null = null;
const MAX_AGE_MS = 5000;

subscribePlayerEvent('timestamp', (event) => {
  const at = new Date(event.detail?.timestamp ?? NaN);
  if (!Number.isNaN(at.getTime())) pictureTime = { player: event.target, at, heard: performance.now() };
});

/** Of the picture that a player shows; the PC's when the player tells none. */
export function timeOf(player: unknown): Date {
  const isFresh = pictureTime !== null && pictureTime.player === player && performance.now() - pictureTime.heard < MAX_AGE_MS;
  return isFresh ? pictureTime!.at : new Date();
}

/** Into the event history. Returns its title and text. */
export function recordRule({ rule, detection }: RuleEvent, device: string, channel: string, at: Date): { event: string; source: string } {
  const event = t('analysis.ruleEvent', { rule: rule.name });
  const limit = rule.kind === 'stay' || rule.kind === 'count' ? ` ${rule.limit}` : '';
  const source = `${t(`analysis.rule_${rule.kind}`)}${limit} · ${t(`analysis.${detection.className}`)} ${Math.round(detection.confidence * 100)}%`;
  noteSeenRule(`${device}/${channel}`, detection.className, rule.name);
  shareRule(device, { rule: rule.name, kind: rule.kind, object: detection.className, confidence: detection.confidence });
  addOnvifHistoryEntry({ at, device, event, source, topic: `analysis/${rule.kind}` });
  return { event, source };
}

/** A rule of the selected player's camera. */
export function reportRule(met: RuleEvent): void {
  const player = state.getSelectedPlayer() as any;
  noteRuleEvent(player);
  const { event, source } = recordRule(met, String(player?.hostname ?? ''), String(player?.channel ?? '1'), timeOf(player));
  const { enabled, durationSec } = getOnvifToastSettings();
  if (enabled) showEventToast({ title: event, message: source, tone: 'warn', durationMs: durationSec * 1000 });
}
