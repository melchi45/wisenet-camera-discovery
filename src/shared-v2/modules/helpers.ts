// Shared helpers -- SRS FR-15. Ported 1:1 from src/shared/window.ts's own
// top-level helper functions, including their exact (sometimes odd)
// behavior -- see docs/window-ui/DESIGN.md's "Deviations from legacy
// behavior" for the short list of things intentionally NOT reproduced;
// everything else here, including quirks, is deliberate fidelity, not an
// oversight.

import { state } from './state';
import { shouldAutoScrollToBottom, notifyContentChanged } from '../../component/textarea-search/textarea-search';
import { appendToArchive } from '../../component/log-archive/log-archive';
import { getLogPanelSettings } from '../../component/settings-dashboard/settings-dashboard';
import { noteLogPanelAppend } from './logDock';

/** Circular/non-enumerable-property-safe error stringifier -- JSON.stringify(error)
 *  alone yields "{}" for real Error/DOMException instances since V8 defines
 *  .message/.name/.stack as non-enumerable. */
export function errorDetails(error: any): string {
  if (error === null || typeof error !== 'object') {
    return String(error);
  }
  try {
    return JSON.stringify(error, Object.getOwnPropertyNames(error));
  } catch (e) {
    return String(error);
  }
}

/** Circular-reference-safe JSON.stringify, used throughout for debug logging. */
export function fastJsonStringfy(obj: any): string {
  const cache: any[] = [];
  const data = JSON.stringify(obj, (_key, value) => {
    if (typeof value === 'object' && value !== null) {
      if (cache.indexOf(value) !== -1) {
        return undefined;
      }
      cache.push(value);
    }
    return value;
  });
  return data;
}

/** Vanilla equivalent of jQuery's `$('<tag/>', {attr: value, ...})`.
 *  `text` is special-cased to textContent; every other key becomes an
 *  HTML attribute. */
export function createEl(tag: string, attrs: { [key: string]: any }): HTMLElement {
  const el = document.createElement(tag);
  for (const key in attrs) {
    if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue;
    if (key === 'text') {
      el.textContent = attrs[key];
    } else {
      el.setAttribute(key, attrs[key]);
    }
  }
  return el;
}

/** Throws typed AuthErrors for missing/invalid username/password/hostname/port.
 *  Preserved exactly, including the port check's own bug: `port` is always
 *  a string (`.value`), so `Number.isInteger(port)` is always false and this
 *  branch never actually throws for a non-empty port -- see DESIGN.md (not
 *  listed as a deviation; kept as-is like every other undocumented quirk). */
export function checkUserAccount(): void {
  const username = (document.getElementById('username') as HTMLInputElement).value;
  const password = (document.getElementById('password') as HTMLInputElement).value;
  const hostname = (document.getElementById('hostname') as HTMLInputElement).value;
  const port = (document.getElementById('port') as HTMLInputElement).value;

  if (typeof username !== 'string' || username === '') {
    throw new (window as any).AuthError({
      errorCode: (window as any).fromHex('0x0402'),
      place: 'window.ts:checkUserAccount',
      message: 'Invalid User Name',
    });
  }
  if (typeof password !== 'string' || password === '') {
    throw new (window as any).AuthError({
      errorCode: (window as any).fromHex('0x0403'),
      place: 'window.ts:checkUserAccount',
      message: 'Invalid User Password',
    });
  }
  if (typeof hostname !== 'string' || hostname === '') {
    throw new (window as any).AuthError({
      errorCode: (window as any).fromHex('0x0401'),
      place: 'window.ts:checkUserAccount',
      message: 'Invalid hostname',
    });
  }
  if (port === '' || Number.isInteger(port as any)) {
    throw new (window as any).AuthError({
      errorCode: (window as any).fromHex('0x040F'),
      place: 'window.ts:checkUserAccount',
      message: 'Invalid port number',
    });
  }
}

function pad(n: number, size: number): string {
  const sign = Math.sign(n) === -1 ? '-' : '';
  return sign + new Array(size).concat([Math.abs(n)]).join('0').slice(-size);
}

/** Formats a numeric GMT offset (hours, possibly fractional -- e.g. `5.5` for
 *  GMT+05:30, `5.75` for GMT+05:45) as a `+HH:MM`/`-HH:MM` string for
 *  SUNAPI's Z-suffixed timestamps. DEVIATION from `src/shared/window.ts`'s
 *  original `gettimezonestring()` (DESIGN.md): the original's own
 *  minute-detection regex (`/\d*.?(\w{2})?/`) is fully optional end to end,
 *  so it matches every input including the empty string -- the "30" branch
 *  it guards was dead code, and every half/45-minute timezone (GMT+05:30,
 *  GMT-03:30, GMT+05:45, ...) silently rendered as `:00` instead, which fed
 *  straight into `moment(...).utcOffset(...)` in playback.ts/
 *  playbackCalendar.ts and shifted real SUNAPI search queries by up to 45
 *  minutes. The original also only added a `:` separator for the
 *  zero/negative branch, producing malformed strings like `+0500` (no
 *  colon) for positive offsets. Fixed here by computing minutes directly
 *  from the fractional part instead of pattern-matching the input string. */
export function gettimezonestring(timezone: number | string): string {
  const n = parseFloat(String(timezone));
  const sign = n < 0 ? '-' : '+';
  const hours = Math.floor(Math.abs(n));
  const minutes = Math.round((Math.abs(n) - hours) * 60);
  return sign + pad(hours, 2) + ':' + pad(minutes, 2);
}

/** `attributes` (the resolved /stw-cgi/attributes.cgi response) is either a
 *  parsed object (JSON-firmware devices) or a raw XML string -- no XML
 *  capabilities parser exists in this codebase, so this reads a single
 *  named <attribute value="..."/> out of either shape. */
export function getCapabilityValue(attributes: any, name: string): any {
  if (attributes === null || typeof attributes === 'undefined') {
    return undefined;
  }
  if (typeof attributes === 'string') {
    const match = attributes.match(new RegExp('<attribute\\s+name="' + name + '"[^>]*\\svalue="([^"]*)"'));
    return match ? match[1] : undefined;
  }
  return attributes[name];
}

/** SUNAPI's Timeline Search only honors a Z-suffixed (UTC) date on devices
 *  whose capabilities declare SearchByUTCTime=true -- disables #use_gmt
 *  (forcing it off if it was on) when the device doesn't declare support. */
export function applySearchByUTCTimeCapability(attributes: any, changeusegmt: () => void): void {
  try {
    const useGmtCheckbox = document.getElementById('use_gmt') as HTMLInputElement;
    const searchByUTCTime = getCapabilityValue(attributes, 'SearchByUTCTime');

    if (typeof searchByUTCTime === 'undefined') {
      return;
    }

    const supportsUtcSearch = searchByUTCTime === true || searchByUTCTime === 'True' || searchByUTCTime === 'true';
    useGmtCheckbox.disabled = !supportsUtcSearch;

    if (!supportsUtcSearch && useGmtCheckbox.checked) {
      useGmtCheckbox.checked = false;
      changeusegmt();
    }
  } catch (error) {
    console.error(error);
  }
}

export interface EventSubGroup {
  value: number;
  group: string;
  subgroup?: string;
  class: string;
}

/** Maps a SUNAPI event-type string to timeline group/subgroup/class metadata. */
export function checkEventSubGroup(eventType: string): EventSubGroup {
  switch (eventType.toLowerCase()) {
    case 'normal':
      return { value: 1, group: 'Normal', class: 'normal' };
    case 'motiondetection':
      return { value: 2, group: 'Event', subgroup: 'motiondetection', class: 'motiondetection' };
    case 'audiodetection':
      return { value: 3, group: 'Event', subgroup: 'audiodetection', class: 'audiodetection' };
    case 'facedetection':
      return { value: 4, group: 'Event', subgroup: 'facedetection', class: 'facedetection' };
    case 'audioanalysis':
      return { value: 5, group: 'Event', subgroup: 'audioanalysis', class: 'audioanalysis' };
    case 'videoanalysis':
      return { value: 6, group: 'Event', subgroup: 'videoanalysis', class: 'videoanalysis' };
    case 'defocusdetection':
      return { value: 7, group: 'Event', subgroup: 'defocusdetection', class: 'defocusdetection' };
    default:
      return { value: 8, group: 'Event', subgroup: 'unknown', class: 'unknown' };
  }
}

/** Same mapping for AI-specific event types (person/face/vehicle/etc.). */
export function checkAIEventSubGroup(eventType: string): EventSubGroup {
  switch (eventType.toLowerCase()) {
    case 'person':
      return { value: 1, group: 'Event', subgroup: 'person', class: 'ai' };
    case 'face':
      return { value: 2, group: 'Event', subgroup: 'face', class: 'ai' };
    case 'facerecognition':
      return { value: 3, group: 'Event', subgroup: 'facerecognition', class: 'ai' };
    case 'vehicle':
      return { value: 4, group: 'Event', subgroup: 'vehicle', class: 'ai' };
    case 'licenseplate':
      return { value: 5, group: 'Event', subgroup: 'licenseplate', class: 'ai' };
    default:
      return { value: 8, group: 'Event', subgroup: 'unknown', class: 'unknown' };
  }
}

/** Intentional shared-v2-only deviation from src/shared/window.ts's own
 *  unconditional version (docs/textarea-search-component/SRS.md FR-1/FR-2):
 *  gated on shouldAutoScrollToBottom() so a user who has scrolled #debug up
 *  to read earlier lines, or who has an active Search query, doesn't get
 *  yanked back to the bottom by the next appended line. Also the choke
 *  point (called right after every #debug append -- changedebug() and
 *  videoControl.ts's onError()) that keeps an active search's match list
 *  and gutter in sync with newly-appended content (FR-18) -- called
 *  unconditionally, independent of the auto-scroll gate above. */
export function scrollbottom(): void {
  notifyContentChanged('debug');
  scheduleScrollToBottom('debug');
}

/** See scrollbottom()'s comment -- same deviation, for #rtsp. */
export function scrollbottomrtsp(): void {
  notifyContentChanged('rtsp');
  scheduleScrollToBottom('rtsp');
}

/** See scrollbottom()'s comment -- same deviation, for #result (FR-12.10). */
export function scrollbottomdiscovery(): void {
  notifyContentChanged('result');
  scheduleScrollToBottom('result');
}

/** FR-2.7 / FR-12.10 (src/shared-v2/-only): the Discovery log's device line.
 *  In the extension, discovery usually runs in the background service worker,
 *  whose socket.ts displayResult() has no `document` and so never writes
 *  `#result` -- the page only gets each result as a `wisenet-discover-result`
 *  runtime message (and the known-devices catch-up on load). When the page
 *  runs discovery itself (nodejs target, extension manual mode),
 *  debugPanels.ts's installDiscoveryLogHooks() suppresses socket.ts's own
 *  `#result` write and calls this instead. Either way the line goes through
 *  appendLogPanelLine() (ceiling, archive, sticky-scroll) and honours the
 *  panel's Use/Beautify controls. */
export function appendDiscoveryLogLine(result: unknown): void {
  // FR-12.10: Beautify pretty-prints each device as indented JSON.
  appendDiscoveryLogText(state.discoveryBeautify ? JSON.stringify(result, null, 2) : JSON.stringify(result));
}

/** FR-12.10: the single append path for #result -- device lines
 *  (appendDiscoveryLogLine()) and socket.ts's logStatus() status lines
 *  (routed here by debugPanels.ts's installDiscoveryLogHooks()) alike, gated
 *  on the Discovery panel's "Use" checkbox (state.useDiscovery). */
export function appendDiscoveryLogText(text: string): void {
  if (!state.useDiscovery) {
    return;
  }
  const el = document.getElementById('result') as HTMLTextAreaElement | null;
  if (el === null) {
    return;
  }
  appendLogPanelLine(el, text);
  notifyContentChanged('result');
  scheduleScrollToBottom('result');
}

/** See scrollbottom()'s comment -- same deviation, for #onvif_info. */
export function scrollbottomonvif(): void {
  notifyContentChanged('onvif_info');
  scheduleScrollToBottom('onvif_info');
}

/** FR-12.8 (src/shared-v2/-only): real freeze, reproduced live against a
 *  TID-A801 (192.168.44.33) and reported directly by the user as "that camera
 *  won't play": the three scrollbottom*() functions above used to set
 *  `scrollTop = scrollHeight - clientHeight` synchronously on EVERY appended
 *  line. Reading `scrollHeight` right after `setRangeText()` forces a full
 *  layout of the textarea (up to the 100,000-char ceiling of wrapped XML),
 *  and that camera's per-frame ONVIF metadata turned it into a continuous
 *  main-thread lock -- a CPU profile showed ~41.6s of a 46s window spent in
 *  scrollbottomonvif() alone, with the page unresponsive and no video drawn.
 *  It happened with the ONVIF panel collapsed too: a closed `<details>`'s
 *  content still gets laid out on demand when script reads its geometry.
 *  Now coalesced to at most one layout read per panel per animation frame,
 *  skipped entirely while the panel's `<details>` is closed (the
 *  disclosure's 'toggle' listener in debugPanels.ts scrolls it to the
 *  bottom once on open instead). shouldAutoScrollToBottom() (which itself
 *  reads scroll geometry) is evaluated inside the frame callback too. */
const pendingScrollToBottom = new Set<string>();
let scrollToBottomFrame: number | null = null;

function isInsideClosedDetails(el: HTMLElement): boolean {
  const details = el.closest('details');
  return details !== null && !details.open;
}

export function scrollLogPanelToBottomNow(targetId: string): void {
  const el = document.getElementById(targetId) as HTMLTextAreaElement | null;
  if (el === null || isInsideClosedDetails(el)) {
    return;
  }
  if (shouldAutoScrollToBottom(targetId)) {
    el.scrollTop = el.scrollHeight - el.clientHeight;
  }
}

function scheduleScrollToBottom(targetId: string): void {
  pendingScrollToBottom.add(targetId);
  if (scrollToBottomFrame !== null) {
    return;
  }
  scrollToBottomFrame = requestAnimationFrame(() => {
    scrollToBottomFrame = null;
    const ids = [...pendingScrollToBottom];
    pendingScrollToBottom.clear();
    ids.forEach(scrollLogPanelToBottomNow);
  });
}

/** FR-12.3: the single choke point most player/SUNAPI handlers funnel
 *  through -- appends to #debug and scrolls, both gated on state.useDebug
 *  (scrollbottom() does NOT run when useDebug is off -- preserved exactly). */
/** DEFAULT upper bound on any one log panel's (`#debug`/`#rtsp`/
 *  `#onvif_info`) text, in characters -- SRS FR-12.7. Now only the default:
 *  the effective value is read fresh from
 *  `src/component/settings-dashboard/`'s `getLogPanelSettings()` on every
 *  append, so it's user-tunable at runtime (⚙️ → "Keep in panel").
 *
 *  Real, severe leak this originally fixed, reported directly by the user as
 *  the browser's own task-manager footprint climbing to ~9GB over a long Live
 *  session: every panel used to grow by plain `el.value = el.value + data`
 *  with nothing ever trimming it (the markup's `maxlength="5000"` only limits
 *  *typed* input, never programmatic value changes, and the `input` listener
 *  that enforced it fires only on user edits for the same reason), so a
 *  per-frame feed -- above all the player's `meta` event, one ONVIF metadata
 *  XML frame per video frame, `beautifyXml()`-expanded, into `#onvif_info` --
 *  accumulated for the life of the page. Trimmed from the *front* at a line
 *  boundary so the oldest visible line is always a whole one. */
export const DEFAULT_LOG_PANEL_MAX_CHARS = 100_000;

/** DEFAULT ceiling used instead of `DEFAULT_LOG_PANEL_MAX_CHARS` while a
 *  panel is paused -- also user-tunable at runtime (⚙️ → "Keep while
 *  paused").
 *
 *  Real, previously-unfound bug this exists for: trimming removes characters
 *  from the FRONT of the buffer, which shifts the position of every character
 *  after it -- including whatever the user currently has centered in view via
 *  a search (`textarea-search.ts`'s `revealMatch()`/the match gutter). Even
 *  with `scrollTop` numerically preserved (below), the TEXT actually shown at
 *  that fixed pixel position keeps changing underneath the user as trimming
 *  continues -- functionally indistinguishable from continuous scrolling
 *  (reported directly by the user: a revealed match's gutter tick kept
 *  drifting upward for as long as new content kept arriving). So while paused
 *  (`shouldAutoScrollToBottom()` false -- scrolled away from the bottom, an
 *  active search, or a manual text selection), the panel is allowed to grow
 *  well past the normal cap, and catches up the moment auto-scroll resumes.
 *  See DESIGN.md's "Trimming is deferred, not just the explicit scroll, while
 *  paused". */
export const DEFAULT_LOG_PANEL_PAUSED_MAX_CHARS = 2_000_000;

/** How far past `cap` the buffer is allowed to grow before
 *  `appendLogPanelLine()` actually pays the trim cost again -- a real,
 *  distinct root cause behind "memory keeps climbing" reported directly by
 *  the user for the ONVIF Information panel specifically (one append per
 *  video frame). Trimming back down to ~`cap` on EVERY single over-cap
 *  append (the previous behavior) meant a full `el.value` read-back +
 *  `indexOf` scan + `slice()` copy -- each one O(buffer size), i.e. up to
 *  100,000 or 2,000,000 characters -- ran on every single frame once the
 *  panel reached steady-state size, since one more line always pushed it
 *  back over `cap` again immediately. For a high-frequency source that's
 *  dozens of large-string copies per second, continuously generating
 *  garbage faster than it can be reclaimed -- what actually showed up as
 *  climbing memory even though the cap itself genuinely still held (this is
 *  NOT the same bug as either of the two entries above; see MEMORY.md).
 *  1.25 allows the buffer to grow 25% past `cap` between trims -- a
 *  bounded, modest increase in worst-case size in exchange for roughly a
 *  4x-to-tens-of-x reduction in how often the expensive trim path runs
 *  (depending on how large one appended line is relative to `cap`). Applies
 *  uniformly to both `LOG_PANEL_MAX_CHARS`/`LOG_PANEL_PAUSED_MAX_CHARS`,
 *  since both already flow through the same `cap` variable below. */
const TRIM_HYSTERESIS_RATIO = 1.25;

/** Per-panel character accounting, so neither appending nor trimming ever
 *  has to read `el.value` back. `total` mirrors `el.textLength` (a plain
 *  IDL number -- unlike `el.value`, reading it does NOT materialize the
 *  whole buffer as a JS string), and `lineLengths` holds each whole line
 *  currently in the element, oldest first, which is what makes the trim
 *  boundary computable from numbers alone. */
interface PanelTrimState {
  total: number;
  lineLengths: number[];
}
const panelTrimStates = new Map<string, PanelTrimState>();

/** The ONLY remaining full-buffer read in this file, and it only runs when
 *  something OUTSIDE this function changed the element's content behind our
 *  back -- `oncleardebug()`/`onclearonvif()`'s `value = ''`, a user typing
 *  directly into the panel, or a test seeding `value` -- detected by
 *  comparing our own accounting against the authoritative (cheap)
 *  `el.textLength`. Self-healing by design: no caller has to remember to
 *  invalidate anything. */
function syncPanelTrimState(el: HTMLTextAreaElement): PanelTrimState {
  const existing = panelTrimStates.get(el.id);
  if (existing !== undefined && existing.total === el.textLength) {
    return existing;
  }

  const value = el.value;
  const lineLengths: number[] = [];
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\n') {
      lineLengths.push(i - start + 1);
      start = i + 1;
    }
  }
  if (start < value.length) {
    lineLengths.push(value.length - start);
  }
  const rebuilt: PanelTrimState = { total: value.length, lineLengths };
  panelTrimStates.set(el.id, rebuilt);
  return rebuilt;
}

/** Drops whole lines off the FRONT until the element fits `cap`, entirely
 *  from `state`'s own numbers -- no `el.value` read, and the removal itself
 *  is an in-place `setRangeText()` splice rather than a rebuild. Does
 *  nothing until the element is past `cap * TRIM_HYSTERESIS_RATIO`, so a
 *  panel sitting at its steady-state size doesn't pay for a trim on every
 *  single append.
 *
 *  Never removes the last remaining line (the panel can't empty itself); a
 *  single line longer than the whole cap keeps only its own tail, preserved
 *  from the original implementation. Returns how many characters went. */
function trimToCapacity(el: HTMLTextAreaElement, state: PanelTrimState, cap: number): number {
  if (state.total <= cap * TRIM_HYSTERESIS_RATIO) {
    return 0;
  }

  let removeChars = 0;
  while (state.lineLengths.length > 1 && state.total - removeChars > cap) {
    removeChars += state.lineLengths[0];
    state.lineLengths.shift();
  }
  const remaining = state.total - removeChars;
  if (state.lineLengths.length === 1 && remaining > cap) {
    const excess = remaining - cap;
    removeChars += excess;
    state.lineLengths[0] -= excess;
  }
  if (removeChars > 0) {
    el.setRangeText('', 0, removeChars, 'preserve');
    state.total = el.textLength; // authoritative -- see appendLogPanelLine()
  }
  return removeChars;
}

/** The single append path every log panel goes through (`changedebug()`/
 *  `changertsp()`/`changeonvif()` here, `onError()` in `videoControl.ts`).
 *
 *  Deliberately never touches `el.value` -- neither the getter nor the
 *  setter. The previous implementation did `el.value + data + '\r\n'` and
 *  assigned the result back, which copied the ENTIRE buffer (up to the
 *  paused ceiling, 2,000,000 characters by default) on every single
 *  appended line regardless of whether anything was trimmed. For a
 *  per-video-frame source like `#onvif_info` that is tens of megabytes of
 *  large-string garbage per second, continuously -- the real reason panel
 *  memory kept climbing, and something none of the earlier cap/throttle/
 *  hysteresis fixes addressed, since all three only changed how OFTEN the
 *  trim ran, not the per-append copy. `setRangeText()` splices in place
 *  inside the element instead, so the cost is proportional to the appended
 *  line, not to the buffer. Verified in a real browser before this rewrite
 *  (see MEMORY.md): it is NOT limited by the markup's `maxlength="5000"`,
 *  does NOT fire an `input` event (which `debugPanels.ts`'s own listener
 *  would otherwise truncate on), and `'preserve'` keeps an existing
 *  selection intact across the splice -- which is now what makes Ctrl+A/
 *  Ctrl+C survive incoming lines, instead of the manual save/restore this
 *  function used to do.
 *
 *  Appends a bare `'\n'`, not `'\r\n'`: `HTMLTextAreaElement`'s own
 *  value-sanitization normalizes `'\r\n'` to `'\n'` anyway (this file's own
 *  equivalence test TC-54 found that the hard way), so writing `'\n'`
 *  directly is what keeps the accounting above exactly equal to what the
 *  element actually stores.
 *
 *  `el.id` is one of 'debug'/'rtsp'/'onvif_info' at every real call site. */
export function appendLogPanelLine(el: HTMLTextAreaElement, data: string): void {
  const state = syncPanelTrimState(el);
  const line = data + '\n';

  // Handed to the log archive (docs/log-archive-component/) on APPEND, not
  // on trim -- a numeric trim has no trimmed-off text to hand over, and
  // reading it back would reintroduce exactly the full-buffer read this
  // rewrite exists to remove. Side benefit: the archive now holds the
  // complete history including what's still visible, rather than only
  // whatever had already scrolled past the cap. A no-op unless the user has
  // connected a folder for this panel.
  appendToArchive(el.id, line);
  // FR-2.8: unread badge on the log dock's tab while this panel is closed.
  noteLogPanelAppend(el.id);

  const paused = !shouldAutoScrollToBottom(el.id);
  const panelSettings = getLogPanelSettings();
  const cap = paused ? panelSettings.pausedMaxChars : panelSettings.liveMaxChars;

  // FR-12.8: read ONLY when paused (the one case that restores it below).
  // Reading `scrollTop` right after the previous append's `setRangeText()`
  // forces a synchronous layout of the whole (up to 100,000-char) textarea --
  // on every appended line. Unconditional, this was the real cause of a
  // reproduced full-page freeze on a TID-A801 (192.168.44.33) whose per-frame
  // ONVIF metadata hit #onvif_info: a CPU profile put 22.4s of a 25s window
  // in this function's own self time, page unresponsive, no video drawn.
  const prevScrollTop = paused ? el.scrollTop : 0;

  // Re-read `textLength` (cheap -- a plain IDL number, no string
  // materialization) rather than assuming `line.length` characters landed:
  // `data` itself can legitimately contain `\r\n` (`beautifyXml()` joins ONVIF
  // metadata with it), and the element's own value-sanitization collapses each
  // of those to a single `\n`. Assuming the pre-insert length would drift the
  // accounting by one character per embedded newline on every append, which
  // syncPanelTrimState() would then "fix" with a full-buffer rebuild every
  // single time -- silently undoing this whole design.
  const previousTotal = state.total;
  el.setRangeText(line, previousTotal, previousTotal, 'preserve');
  state.total = el.textLength;
  const inserted = state.total - previousTotal;
  if (inserted > 0) {
    state.lineLengths.push(inserted);
  }

  trimToCapacity(el, state, cap);

  // Still guarded: `setRangeText()` can move the element's own scrollTop as
  // a side effect, independent of scrollbottom()'s own
  // shouldAutoScrollToBottom() gate (which only controls a separate,
  // explicit scroll-to-bottom assignment). The selection no longer needs
  // restoring -- `'preserve'` above adjusts it correctly, including across
  // the front-trim, which the old manual restore could not do.
  if (paused) {
    el.scrollTop = prevScrollTop;
  }
}

/** Applies the same numeric, no-full-read trim to a panel this file does not
 *  own the append path for -- specifically `#result`, which
 *  `src/common/scripts/socket.ts` writes to directly with `value +=`
 *  (reused unmodified from `src/shared/`, a documented Non-Goal to fork), so
 *  it had no ceiling at all and grew for the life of the page. Called from
 *  `debugPanels.ts` on the `discover` event socket.ts already dispatches. */
export function trimLogPanel(el: HTMLTextAreaElement): void {
  // Nothing is handed to the archive here, unlike appendLogPanelLine():
  // socket.ts appends to `#result` without going through this file at all,
  // so there's no append-time hook to archive from, and reading the trimmed
  // text back would mean exactly the full-buffer read this design removes.
  // Discovery output is low-volume (one line per device) and already
  // mirrored in the discovery table, so this is an accepted gap.
  const state = syncPanelTrimState(el);
  const panelSettings = getLogPanelSettings();
  const paused = !shouldAutoScrollToBottom(el.id);
  const prevScrollTop = paused ? el.scrollTop : 0; // FR-12.8 -- see appendLogPanelLine()
  const removed = trimToCapacity(el, state, paused ? panelSettings.pausedMaxChars : panelSettings.liveMaxChars);
  if (removed > 0 && paused) {
    el.scrollTop = prevScrollTop;
  }
}

export function changedebug(data: string): void {
  if (state.useDebug) {
    appendLogPanelLine(document.getElementById('debug') as HTMLTextAreaElement, data);
    scrollbottom();
  }
}

/** FR-12.4: player 'rtsp' event -> #rtsp textarea. Takes the already-
 *  formatted string (the caller, onrtsp in playerEvents.ts, prepends
 *  "RTSP: " itself -- matching the original's own onrtsp/changertsp split). */
export function changertsp(data: string): void {
  appendLogPanelLine(document.getElementById('rtsp') as HTMLTextAreaElement, data);
  scrollbottomrtsp();
}

/** Lightweight XML pretty-printer for the ONVIF Information panel's Beautify
 *  toggle (SRS FR-12.5) -- no XML parser is loaded on this page (see
 *  `@melchi45/rtsp-over-websocket`'s RTSPOverWebSocket.ts onRTSPOverWebSocketMeta()
 *  comment: the optional `window.parser`/fast-xml-parser CDN script that
 *  would populate `meta.json` is never loaded here), so this works on the
 *  raw XML string directly rather than re-serializing a parsed DOM. Inserts
 *  a newline between every `><` boundary, then indents each resulting line
 *  by nesting depth (closing tags dedent before printing, opening tags
 *  indent after). Not a full XML parser -- doesn't special-case CDATA or
 *  multi-line comments -- but ONVIF metadata frames are plain nested
 *  elements with no such constructs, so this is sufficient for display. */
export function beautifyXml(xml: string): string {
  const PADDING = '  ';
  const lines = xml.replace(/(>)(<)(\/*)/g, '$1\r\n$2$3').split('\r\n');
  let pad = 0;
  return lines
    .map((line) => {
      const isClosing = /^<\//.test(line);
      const isSelfClosing = /\/>$/.test(line);
      const isDeclaration = /^<[?!]/.test(line);
      // A line ending in "</tag>" without itself starting with "</" is an
      // opening tag with its content and closing tag all on one line (e.g.
      // "<b>text</b>") -- already balanced, no net indent change.
      const isOpenAndClose = !isClosing && !isSelfClosing && !isDeclaration && /<\/[^>]+>$/.test(line);
      const isOpenOnly = !isClosing && !isSelfClosing && !isDeclaration && !isOpenAndClose;

      if (isClosing) {
        pad = Math.max(pad - 1, 0);
      }
      const indented = PADDING.repeat(pad) + line;
      if (isOpenOnly) {
        pad += 1;
      }
      return indented;
    })
    .join('\r\n');
}

/** Mirrors changedebug()'s choke-point pattern for the ONVIF Information
 *  panel -- player 'meta' event (onmeta() in videoControl.ts) -> #onvif_info
 *  textarea, gated on state.useOnvif. */
export function changeonvif(data: string): void {
  if (state.useOnvif) {
    appendLogPanelLine(document.getElementById('onvif_info') as HTMLTextAreaElement, data);
    scrollbottomonvif();
  }
}
