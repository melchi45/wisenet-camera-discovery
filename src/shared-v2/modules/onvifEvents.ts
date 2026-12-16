// ONVIF event notification parsing + rising-edge tracking -- SRS FR-12.9,
// docs/window-ui/DESIGN.md "ONVIF event notifications". Pure logic, no DOM
// output: onvifEventToast.ts turns what this returns into toasts.
//
// Only `tt:Event/wsnt:NotificationMessage` is read. `tt:VideoAnalytics`
// frames (per-video-frame object metadata) arrive several times a second and
// are deliberately ignored -- the cheap string gate in
// hasOnvifEventNotification() skips them without ever building a DOM.
//
// Element lookup is by localName, never by prefix: vendors pick their own
// prefixes (`tt:`, `wsnt:`, `tns1:`, `tnssamsung:` in a Wisenet stream, but
// nothing guarantees those spellings).

import type { ToastTone } from '../../component/toast/toast';

export interface OnvifNameValue {
  name: string;
  value: string;
}

export interface OnvifEventNotification {
  /** `wsnt:Topic`'s text as sent, e.g. `tns1:Device/tns1:Trigger/tns1:Relay`. */
  topic: string;
  /** Same topic with every segment's namespace prefix removed, e.g.
   *  `Device/Trigger/Relay` -- what matching and display use. */
  topicPath: string;
  /** `tt:Message`'s `UtcTime` attribute. */
  utcTime?: string;
  /** `tt:Message`'s `PropertyOperation`: `Initialized` / `Changed` /
   *  `Deleted`, or undefined for a stateless (pulse) event. */
  propertyOperation?: string;
  source: OnvifNameValue[];
  key: OnvifNameValue[];
  data: OnvifNameValue[];
}

/** Cheap pre-check, run on every 'meta' event before any parsing. */
export function hasOnvifEventNotification(xml: string): boolean {
  return xml.indexOf('NotificationMessage') !== -1;
}

function stripPrefix(segment: string): string {
  const colon = segment.lastIndexOf(':');
  return colon === -1 ? segment : segment.slice(colon + 1);
}

export function normalizeTopicPath(topic: string): string {
  return topic
    .trim()
    .split('/')
    .map((segment) => stripPrefix(segment.trim()))
    .filter((segment) => segment !== '')
    .join('/');
}

/** A real stream declares every prefix on its root element, but a vendor
 *  stream (or a hand-written fixture) that omits one makes DOMParser report
 *  an "undefined namespace prefix" error and drop the content. Declare any
 *  undeclared prefix on the root as a placeholder namespace and retry --
 *  only localNames are read afterwards, so the URI itself never matters. */
function declareMissingPrefixes(xml: string): string {
  const used = new Set<string>();
  const prefixPattern = /<\/?([A-Za-z_][\w.-]*):[A-Za-z_]|\s([A-Za-z_][\w.-]*):[A-Za-z_][\w.-]*\s*=/g;
  let match: RegExpExecArray | null;
  while ((match = prefixPattern.exec(xml)) !== null) {
    const prefix = match[1] ?? match[2];
    if (prefix !== undefined && prefix !== 'xmlns' && prefix !== 'xml') {
      used.add(prefix);
    }
  }
  const missing = [...used].filter((prefix) => !new RegExp(`xmlns:${prefix.replace(/[.-]/g, '\\$&')}\\s*=`).test(xml));
  if (missing.length === 0) {
    return xml;
  }
  const declarations = missing.map((prefix) => ` xmlns:${prefix}="urn:undeclared:${prefix}"`).join('');
  // Insert into the first element start tag (skipping an XML declaration).
  return xml.replace(/<(?![?!])([^\s/>]+)/, (whole) => whole + declarations);
}

function parseXml(xml: string): Document | null {
  const parser = new DOMParser();
  let doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    doc = parser.parseFromString(declareMissingPrefixes(xml), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      return null;
    }
  }
  return doc;
}

function childByLocalName(parent: Element, localName: string): Element | null {
  for (const child of Array.from(parent.children)) {
    if (child.localName === localName) {
      return child;
    }
  }
  return null;
}

function readItems(container: Element | null): OnvifNameValue[] {
  if (container === null) {
    return [];
  }
  const items: OnvifNameValue[] = [];
  for (const child of Array.from(container.children)) {
    if (child.localName !== 'SimpleItem' && child.localName !== 'SimpleItemDescription') {
      continue; // tt:ElementItem carries nested XML, not a name/value pair.
    }
    const name = child.getAttribute('Name');
    const value = child.getAttribute('Value');
    if (name !== null && value !== null) {
      items.push({ name, value });
    }
  }
  return items;
}

/** Every `wsnt:NotificationMessage` in one 'meta' XML payload. Returns [] for
 *  non-event metadata and for XML that fails to parse -- never throws. */
export function parseOnvifEventNotifications(xml: string): OnvifEventNotification[] {
  if (!hasOnvifEventNotification(xml)) {
    return [];
  }
  const doc = parseXml(xml);
  if (doc === null) {
    return [];
  }
  const notifications: OnvifEventNotification[] = [];
  for (const node of Array.from(doc.getElementsByTagNameNS('*', 'NotificationMessage'))) {
    const topicEl = childByLocalName(node, 'Topic');
    const topic = topicEl?.textContent?.trim() ?? '';
    if (topic === '') {
      continue;
    }
    // wsnt:Message wraps tt:Message.
    const wrapper = childByLocalName(node, 'Message');
    const message = wrapper !== null ? (childByLocalName(wrapper, 'Message') ?? wrapper) : null;
    notifications.push({
      topic,
      topicPath: normalizeTopicPath(topic),
      utcTime: message?.getAttribute('UtcTime') ?? undefined,
      propertyOperation: message?.getAttribute('PropertyOperation') ?? undefined,
      source: readItems(message !== null ? childByLocalName(message, 'Source') : null),
      key: readItems(message !== null ? childByLocalName(message, 'Key') : null),
      data: readItems(message !== null ? childByLocalName(message, 'Data') : null),
    });
  }
  return notifications;
}

/** Data item names that carry an event's on/off state, in priority order.
 *  Seen in real Wisenet streams: `State` (MotionAlarm, EarlyFireDetection),
 *  `Motion` "1"/"0" (tnssamsung:MotionDetection), `Level` (DigitalInput),
 *  `AlarmActive` (Radiometry/TemperatureAlarm), `LogicalState`
 *  "active"/"inactive" (Relay). The rest are ONVIF Core spellings. */
const STATE_ITEM_NAMES = ['state', 'ismotion', 'motion', 'logicalstate', 'level', 'alarmactive', 'istamper', 'isinside', 'issounddetected', 'active', 'alarm'];

function parseBooleanish(value: string): boolean | undefined {
  switch (value.trim().toLowerCase()) {
    case 'true':
    case '1':
    case 'active':
    case 'on':
      return true;
    case 'false':
    case '0':
    case 'inactive':
    case 'off':
      return false;
    default:
      return undefined;
  }
}

/** `true`/`false` for a stateful event, `null` when the message carries no
 *  recognizable on/off item at all (a pulse event, e.g. a line crossing). */
export function readActiveState(notification: OnvifEventNotification): boolean | null {
  for (const name of STATE_ITEM_NAMES) {
    const item = notification.data.find((candidate) => candidate.name.toLowerCase() === name);
    if (item !== undefined) {
      const parsed = parseBooleanish(item.value);
      if (parsed !== undefined) {
        return parsed;
      }
    }
  }
  for (const item of notification.data) {
    const parsed = parseBooleanish(item.value);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return null;
}

const DEFAULT_COOLDOWN_MS = 5000;

/**
 * Decides which notifications deserve a popup. A camera repeats state, so
 * popping on every message would be unusable:
 *  - `Initialized` messages (the current state of every property, sent in a
 *    burst when the stream starts) are recorded, never shown.
 *  - A stateful event pops only on its false->true edge; a repeated `true`
 *    is ignored, and `false` only records the clear.
 *  - A stateless (pulse) event pops on every non-Initialized message.
 *  - Either way, the same event key pops at most once per cooldown, so a
 *    flapping motion window does not flood the screen.
 * State is keyed by scope (the player element id) + topic + Source items +
 * Key items. A clear that omits `tt:Key` (a real Wisenet motion "off" does --
 * see the player package's onvifMetadata.ts) clears every key under that
 * topic + Source.
 */
export class OnvifEventEdgeTracker {
  private readonly states = new Map<string, boolean>();
  private readonly lastShownAt = new Map<string, number>();

  constructor(
    private readonly cooldownMs: number = DEFAULT_COOLDOWN_MS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  shouldNotify(scope: string, notification: OnvifEventNotification): boolean {
    const itemsText = (items: OnvifNameValue[]): string => items.map((item) => `${item.name}=${item.value}`).join(',');
    const base = `${scope}|${notification.topicPath}|${itemsText(notification.source)}#`;
    const fullKey = base + itemsText(notification.key);
    const operation = notification.propertyOperation;

    if (operation === 'Deleted') {
      this.clearUnder(base);
      return false;
    }

    const active = readActiveState(notification);
    if (active === false) {
      if (notification.key.length === 0) {
        this.clearUnder(base);
      } else {
        this.states.set(fullKey, false);
      }
      return false;
    }

    if (active === true) {
      const previous = this.states.get(fullKey);
      this.states.set(fullKey, true);
      if (operation === 'Initialized' || previous === true) {
        return false;
      }
    } else if (operation === 'Initialized') {
      return false;
    }

    const now = this.now();
    const last = this.lastShownAt.get(fullKey);
    if (last !== undefined && now - last < this.cooldownMs) {
      return false;
    }
    this.lastShownAt.set(fullKey, now);
    return true;
  }

  reset(): void {
    this.states.clear();
    this.lastShownAt.clear();
  }

  private clearUnder(prefix: string): void {
    for (const key of [...this.states.keys()]) {
      if (key.startsWith(prefix)) {
        this.states.set(key, false);
      }
    }
  }
}

interface TopicLabelRule {
  pattern: RegExp;
  label: string;
  tone: ToastTone;
}

/** Matched against topicPath, first hit wins. Unknown topics fall back to
 *  their last topic segment, split into words. */
const TOPIC_LABEL_RULES: TopicLabelRule[] = [
  { pattern: /EarlyFire|FireDetect|Smoke/i, label: 'Fire / Smoke', tone: 'alarm' },
  { pattern: /Temperature|Radiometry/i, label: 'Temperature', tone: 'alarm' },
  { pattern: /Tamper|GlobalSceneChange|Defocus/i, label: 'Tampering', tone: 'alarm' },
  { pattern: /SignalLoss|VideoLoss/i, label: 'Video Loss', tone: 'alarm' },
  { pattern: /StorageFailure|HardwareFailure/i, label: 'Hardware / Storage Failure', tone: 'alarm' },
  { pattern: /Motion/i, label: 'Motion', tone: 'warn' },
  { pattern: /LineDetector|LineCross|Crossed/i, label: 'Line Crossing', tone: 'warn' },
  { pattern: /FieldDetector|ObjectsInside|Intrusion/i, label: 'Intrusion', tone: 'warn' },
  { pattern: /Loiter/i, label: 'Loitering', tone: 'warn' },
  { pattern: /Face/i, label: 'Face', tone: 'warn' },
  { pattern: /Audio|Sound/i, label: 'Audio', tone: 'warn' },
  { pattern: /Relay/i, label: 'Relay', tone: 'info' },
  { pattern: /DigitalInput|AlarmIn/i, label: 'Digital Input', tone: 'info' },
];

export interface OnvifEventDescription {
  label: string;
  tone: ToastTone;
  /** Source + Key items, e.g. `VideoSource: VideoSourceToken-1 · Window: 0`. */
  summary: string;
  /** Local time of `UtcTime` (HH:MM:SS), or '' when absent/unparseable. */
  time: string;
}

function splitWords(segment: string): string {
  return segment.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

export function describeOnvifEvent(notification: OnvifEventNotification): OnvifEventDescription {
  const rule = TOPIC_LABEL_RULES.find((candidate) => candidate.pattern.test(notification.topicPath));
  const segments = notification.topicPath.split('/');
  const label = rule?.label ?? (splitWords(segments[segments.length - 1] ?? '') || notification.topic);
  const summary = [...notification.source, ...notification.key]
    .map((item) => `${item.name}: ${item.value}`)
    .join(' · ');
  let time = '';
  if (notification.utcTime !== undefined) {
    const date = new Date(notification.utcTime);
    if (!Number.isNaN(date.getTime())) {
      // Fixed HH:MM:SS (local time) -- toLocaleTimeString() follows the
      // browser locale, e.g. "12시 54분 20초" in Korean.
      const pad = (n: number): string => String(n).padStart(2, '0');
      time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }
  }
  return { label, tone: rule?.tone ?? 'info', summary, time };
}

/** Comma-separated, case-insensitive substrings matched against the label
 *  and the topic path; an empty filter matches everything. */
export function matchesTopicFilter(filter: string, notification: OnvifEventNotification, label: string): boolean {
  const terms = filter
    .split(',')
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term !== '');
  if (terms.length === 0) {
    return true;
  }
  const haystack = `${label}\n${notification.topicPath}`.toLowerCase();
  return terms.some((term) => haystack.includes(term));
}
