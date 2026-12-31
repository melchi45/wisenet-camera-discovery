// Video analysis: a met rule goes into the event history and, with the popups of
// ONVIF events switched on, over the video.

import { getOnvifToastSettings } from '../../../component/settings-dashboard/settings-dashboard';
import { t } from '../../../component/i18n/i18n';
import { addOnvifHistoryEntry } from '../onvifEventHistory';
import { showEventToast } from '../onvifEventToast';
import { subscribePlayerEvent } from '../playerEventHub';
import { noteRuleEvent } from '../recording/recordingControl';
import { state } from '../state';
import type { RuleEvent } from './rules';

/** The camera's time of the picture, from the player's last event. */
let pictureTime: { player: unknown; at: Date; heard: number } | null = null;
const MAX_AGE_MS = 5000;

subscribePlayerEvent('timestamp', (event) => {
  const at = new Date(event.detail?.timestamp ?? NaN);
  if (!Number.isNaN(at.getTime())) pictureTime = { player: event.target, at, heard: performance.now() };
});

export function reportRule({ rule, detection }: RuleEvent): void {
  const player = state.getSelectedPlayer() as any;
  noteRuleEvent(player);
  const isFresh = pictureTime !== null && pictureTime.player === player && performance.now() - pictureTime.heard < MAX_AGE_MS;
  const at = isFresh ? pictureTime!.at : new Date();
  const event = t('analysis.ruleEvent', { rule: rule.name });
  const limit = rule.kind === 'stay' || rule.kind === 'count' ? ` ${rule.limit}` : '';
  const source = `${t(`analysis.rule_${rule.kind}`)}${limit} · ${t(`analysis.${detection.className}`)} ${Math.round(detection.confidence * 100)}%`;
  addOnvifHistoryEntry({ at, device: String(player?.hostname ?? ''), event, source, topic: `analysis/${rule.kind}` });
  const { enabled, durationSec } = getOnvifToastSettings();
  if (enabled) showEventToast({ title: event, message: source, tone: 'warn', durationMs: durationSec * 1000 });
}
