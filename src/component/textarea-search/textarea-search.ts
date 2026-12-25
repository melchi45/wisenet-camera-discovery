// Reusable log-textarea companion component -- see docs/textarea-search-component/
// (MRD/PRD/SRS/DESIGN/TC) for the full spec.
//
// Unlike src/component/disclosure/ and src/component/switch/ (strict
// progressive enhancement, never generate markup), this component DOES
// generate its own search-bar markup inside an existing EMPTY container --
// there is no pre-existing hand-authored search UI to enhance, so there is
// nothing for a progressive-enhancement model to preserve. It still never
// touches the target <textarea>'s own id/value/attributes (beyond selection
// and scrollTop) or its position among ITS OWN original siblings -- the only
// DOM-structure change is wrapping the target in a new element, needed to
// position the match-gutter overlay (see below); every pre-existing
// append/read call site for the textarea keeps working unchanged.
//
// Three independent behaviors, all scoped to one target <textarea>:
//  1. Sticky-bottom tracking -- shouldAutoScrollToBottom() reports whether a
//     caller that just appended text should also force-scroll the textarea
//     to its bottom. False whenever the user has scrolled the textarea away
//     from its bottom (paused), while the search box has a non-empty query
//     (forced paused, so navigating a search isn't yanked away by incoming
//     log lines), or while the target has a manual (non-collapsed) text
//     selection (so Ctrl+A/Ctrl+C on a still-streaming panel isn't wiped out
//     by the next incoming line) -- see
//     docs/textarea-search-component/SRS.md FR-1..FR-3/FR-26.
//  2. A search bar (text input + regex/case toggles + match count + a
//     Search button + Prev/Next + Esc-to-clear) that finds and cycles
//     through LINES of the target's value containing a match, selecting
//     (native textarea selection, so it's visibly highlighted while
//     focused) and scrolling to the current one. Typing/toggling ONLY
//     recomputes the match count -- it never selects/scrolls the target;
//     that only ever happens on an explicit commit (Enter, the Search
//     button, or Next/Prev) -- see SRS FR-19/FR-20 and DESIGN.md's "Deferred
//     reveal" section for why (a real focus-stealing bug this fixes).
//  3. A slim "match gutter" overlaid on the textarea's right edge showing a
//     clickable tick mark (jumps to that match, SRS FR-27) for every
//     matching line's proportional position in the document, not just the
//     current one -- a minimap-style indicator (SRS FR-14..FR-17), not a
//     full-text highlight overlay (see DESIGN.md for why: no
//     HTML-escaping/innerHTML risk, no font-metric mirroring to keep in
//     sync, far cheaper to keep updated on every keystroke). The current
//     match's own tick is the one exception to the cheap proportional math
//     -- it reuses revealMatch()'s own accurate, line-wrap-aware position
//     (SRS FR-28), since that value's already computed and the two need to
//     visually agree.
//  4. Optional archived-search results (`config.onSearchArchive`, wired to
//     src/component/log-archive/'s LogArchiveController.searchArchive when
//     that panel has one mounted) -- a plain, read-only list rendered under
//     the count/buttons row, refreshed only on a commit (never on a
//     keystroke, an actual disk read). Deliberately not wired into
//     revealMatch()/the gutter/Prev-Next -- archived content isn't in the
//     live target `<textarea>` at all (SRS FR-22..FR-24).
//
// Callers that append text to the target from OUTSIDE this component's own
// search input (i.e. every real log line) must call the exported
// notifyContentChanged(targetId) afterward so an active search's match list
// and the gutter stay in sync with the new content -- see helpers.ts's
// scrollbottom()/scrollbottomrtsp()/scrollbottomonvif() AND
// appendLogPanelLine() (the latter also guards against `.value =`'s own
// native scrollTop/selection side effects while paused -- see DESIGN.md's
// "Why appendLogPanelLine() also needs to preserve scrollTop/selection").
// The actual recompute this triggers is throttled (SRS FR-29) -- a real
// user report of the browser slowing down/crashing while searching a busy,
// high-frequency panel traced to this re-running its O(buffer size) work on
// every single append; see DESIGN.md's "notifyContentChanged() is throttled".

import { onLocaleChanged, t, translateAttribute, translateElement } from '../i18n/i18n';

export interface MountTextareaSearchOptions {
  /** id of an EXISTING, normally-empty wrapper element this component
   *  renders its search-bar markup into. */
  containerId: string;
  /** id of the EXISTING <textarea> this component tracks/searches. */
  targetId: string;
  /** Regex example folded into the search input's `placeholder` (always
   *  shown, alongside a plain-text example -- see updatePlaceholder()).
   *  Default: SRS-defined. */
  examplePattern?: string;
  /** Optional -- src/component/log-archive/'s LogArchiveController.searchArchive,
   *  when that panel has one mounted. Searched (in addition to the live
   *  target) on every commit (Enter/Search button/Next/Prev), never on a
   *  keystroke -- results render as a plain, read-only list (see SRS
   *  FR-22..FR-24), never wired into revealMatch()/the gutter/Prev-Next,
   *  since archived content isn't in the live target at all. */
  onSearchArchive?: (query: string, useRegex: boolean, caseSensitive: boolean) => Promise<{
    lines: string[];
    truncated: boolean;
    error: string | null;
  }>;
}

export interface TextareaSearchController {
  /** False while the user has scrolled the target away from its bottom, or
   *  while the search box is in use (non-empty query) -- callers that
   *  append text to the target and want "stick to bottom" behavior must
   *  check this before force-setting scrollTop. */
  shouldAutoScrollToBottom(): boolean;
  /** Re-runs the active search (if any) and refreshes the match gutter --
   *  call after appending text to the target from outside this component's
   *  own search input, so a stale match list/gutter doesn't linger. No-op
   *  when the search query is empty (nothing to refresh). */
  notifyContentChanged(): void;
  /** Best-effort: clears the mounted guard. No listener teardown is
   *  performed, same convention as switch/disclosure's destroy(). */
  destroy(): void;
}

const BOTTOM_THRESHOLD_PX = 4;
/** FR-1 (v1.9): a 'scroll' event away from the bottom only pauses sticky-
 *  scroll if real user input (wheel/touch/pointer/key) on the target
 *  happened within this window -- long enough to cover a scrollbar drag's
 *  or a smooth wheel scroll's trailing events. */
const USER_SCROLL_INTENT_WINDOW_MS = 1000;
const DEFAULT_EXAMPLE_PATTERN = 'error|warn|\\d+';
/** See notifyContentChanged()'s own comment below (SRS FR-18.1) -- caps how
 *  often an active search actually re-scans the target's full value in
 *  response to newly-appended content, independent of how often content
 *  itself arrives. */
const NOTIFY_CONTENT_CHANGED_THROTTLE_MS = 500;

interface LineRange {
  /** Index of the first character of this line in the full text. */
  start: number;
  /** Index one past the last character of this line (before its `\n`, if any). */
  end: number;
}

function isNearBottom(el: HTMLTextAreaElement): boolean {
  return el.scrollTop + el.clientHeight >= el.scrollHeight - BOTTOM_THRESHOLD_PX;
}

function computeLines(text: string): LineRange[] {
  const lines: LineRange[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      lines.push({ start, end: i });
      start = i + 1;
    }
  }
  lines.push({ start, end: text.length });
  return lines;
}

function escapeForPlainSearch(query: string): string {
  return query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Measures the target's own rendered line height (from computed style,
 *  used for the gutter's cheap proportional tick math and as
 *  measureOffsetTop()'s fallback below) -- falls back to a
 *  1.2x-of-font-size approximation when `line-height` isn't a resolvable
 *  pixel value (e.g. the UA default `normal`). */
function measureLineHeight(target: HTMLTextAreaElement): number {
  const style = window.getComputedStyle(target);
  return parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
}

/** One hidden mirror <div> per target, reused across calls (styling only
 *  needs setting once; only its content changes) rather than
 *  created/destroyed on every reveal. */
const mirrorsByTarget = new WeakMap<HTMLTextAreaElement, HTMLDivElement>();

const MIRROR_STYLE_PROPS = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'tabSize',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
] as const;

function getOrCreateMirror(target: HTMLTextAreaElement): HTMLDivElement {
  const existing = mirrorsByTarget.get(target);
  if (existing !== undefined) {
    return existing;
  }
  const mirror = document.createElement('div');
  // Off-screen, never painted/interactive -- exists purely so its layout
  // engine can tell us where a given character offset would render.
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.top = '0';
  mirror.style.left = '-99999px';
  mirror.style.height = 'auto';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';
  mirror.style.wordBreak = 'break-word';
  mirror.style.boxSizing = 'border-box';
  document.body.appendChild(mirror);
  mirrorsByTarget.set(target, mirror);
  return mirror;
}

/** Measures the pixel distance from the top of `target`'s own content to a
 *  given character offset -- accounting for line-wrapping, which a naive
 *  "line index times line height" calculation ignores entirely (a single
 *  long `\n`-delimited "line", e.g. one `fastJsonStringfy()`-serialized
 *  debug entry, commonly wraps into several rendered rows). Standard
 *  "textarea caret position" technique: a hidden mirror `<div>` matching
 *  the target's box model/font exactly, holding the same text up to
 *  `charOffset`, with a marker element appended right after it whose
 *  `offsetTop` is then the answer -- no native API exists for this. See
 *  DESIGN.md's "Line-wrap-aware reveal position" for why the gutter's own,
 *  much cheaper proportional math is deliberately NOT replaced by this. */
function measureOffsetTop(target: HTMLTextAreaElement, charOffset: number): number {
  const mirror = getOrCreateMirror(target);
  const style = window.getComputedStyle(target);
  mirror.style.width = `${target.offsetWidth}px`;
  for (const prop of MIRROR_STYLE_PROPS) {
    mirror.style[prop] = style[prop];
  }
  mirror.textContent = target.value.slice(0, charOffset);
  const marker = document.createElement('span');
  // A visible character, not an empty span -- some layout engines don't
  // reliably report offsetTop for a completely empty inline element at a
  // line-wrap boundary.
  marker.textContent = '|';
  mirror.appendChild(marker);
  const offsetTop = marker.offsetTop;
  mirror.textContent = ''; // release the (possibly large) text content
  return offsetTop;
}

/** Returns every line containing at least one match, or `error` (the
 *  regex's own message) if `useRegex` is true and `query` doesn't compile. */
function findMatchingLines(
  text: string,
  query: string,
  useRegex: boolean,
  caseSensitive: boolean
): { lines: LineRange[]; error: string | null } {
  if (query === '') {
    return { lines: [], error: null };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(useRegex ? query : escapeForPlainSearch(query), caseSensitive ? '' : 'i');
  } catch (e) {
    return { lines: [], error: e instanceof Error ? e.message : String(e) };
  }

  const lines = computeLines(text);
  const matchingLines = lines.filter((line) => regex.test(text.slice(line.start, line.end)));
  return { lines: matchingLines, error: null };
}

/** Per-target-textarea controller registry, so free functions like
 *  helpers.ts's scrollbottom()/scrollbottomrtsp()/scrollbottomonvif() can
 *  consult pause state (or trigger a refresh) by the target's id without
 *  holding a reference to the controller returned from
 *  mountTextareaSearch(). */
const controllersByTargetId = new Map<string, TextareaSearchController>();

/** True (the legacy always-scroll behavior) for any target id never mounted
 *  through this component -- e.g. panels that don't wire up search. */
export function shouldAutoScrollToBottom(targetId: string): boolean {
  return controllersByTargetId.get(targetId)?.shouldAutoScrollToBottom() ?? true;
}

/** No-op for any target id never mounted through this component. */
export function notifyContentChanged(targetId: string): void {
  controllersByTargetId.get(targetId)?.notifyContentChanged();
}

/** Idempotent -- guarded by `data-textarea-search-mounted`, same convention
 *  as switch/disclosure's mount functions. */
export function mountTextareaSearch(config: MountTextareaSearchOptions): TextareaSearchController {
  const container = document.getElementById(config.containerId);
  if (container === null) {
    throw new Error(`mountTextareaSearch: no element with id "${config.containerId}"`);
  }
  const targetEl = document.getElementById(config.targetId);
  if (targetEl === null || !(targetEl instanceof HTMLTextAreaElement)) {
    throw new Error(`mountTextareaSearch: "${config.targetId}" is not a <textarea> element`);
  }
  // Re-bound to its own const (rather than relying on control-flow narrowing
  // of `targetEl` surviving into the nested functions below, which
  // TypeScript doesn't do across function boundaries) so every closure here
  // sees the definite HTMLTextAreaElement type directly.
  const target: HTMLTextAreaElement = targetEl;

  if (container.dataset.textareaSearchMounted === 'true') {
    return controllersByTargetId.get(config.targetId)!;
  }

  // Wrap the target in its own positioning context for the match-gutter
  // overlay below. Moves the <textarea> itself, never touches its id/
  // attributes/value, and preserves its exact position among its original
  // siblings (the wrapper takes that slot instead).
  const wrap = document.createElement('div');
  wrap.className = 'ts-textarea-wrap';
  target.parentElement!.insertBefore(wrap, target);
  wrap.appendChild(target);

  const gutter = document.createElement('div');
  gutter.className = 'ts-match-gutter';
  wrap.appendChild(gutter);

  container.classList.add('ts-search');

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'ts-search-input';
  translateAttribute(input, 'aria-label', 'list.search');

  const regexLabel = document.createElement('label');
  regexLabel.className = 'ts-search-toggle-label';
  translateAttribute(regexLabel, 'title', 'log.regex');
  const regexCheckbox = document.createElement('input');
  regexCheckbox.type = 'checkbox';
  regexLabel.appendChild(regexCheckbox);
  regexLabel.appendChild(document.createTextNode('.*'));

  const caseLabel = document.createElement('label');
  caseLabel.className = 'ts-search-toggle-label';
  translateAttribute(caseLabel, 'title', 'log.caseSensitive');
  const caseCheckbox = document.createElement('input');
  caseCheckbox.type = 'checkbox';
  caseLabel.appendChild(caseCheckbox);
  caseLabel.appendChild(document.createTextNode('Aa'));

  const count = document.createElement('span');
  count.className = 'ts-search-count';

  const searchButton = document.createElement('button');
  searchButton.type = 'button';
  searchButton.className = 'ts-search-button';
  translateElement(searchButton, 'list.search');
  searchButton.disabled = true;

  const prevButton = document.createElement('button');
  prevButton.type = 'button';
  prevButton.className = 'ts-search-prev';
  translateElement(prevButton, 'log.prev');
  prevButton.disabled = true;
  translateAttribute(prevButton, 'aria-label', 'log.previousMatch');

  const nextButton = document.createElement('button');
  nextButton.type = 'button';
  nextButton.className = 'ts-search-next';
  translateElement(nextButton, 'log.next');
  nextButton.disabled = true;
  translateAttribute(nextButton, 'aria-label', 'log.nextMatch');

  const archiveResults = document.createElement('div');
  archiveResults.className = 'ts-archive-results';
  archiveResults.hidden = true;

  container.append(input, regexLabel, caseLabel, count, searchButton, prevButton, nextButton, archiveResults);

  let scrollPositionPaused = false;
  let hasManualSelection = false;
  let matches: LineRange[] = [];
  let currentIndex = -1;
  let currentMatchContentTop: number | null = null;
  let lastArchiveSearchKey: string | null = null;
  let notifyContentChangedTimer: ReturnType<typeof setTimeout> | null = null;

  // Always visible (not just while the Regex toggle is on) -- a real user
  // report: the placeholder only ever showed the literal word "Search"
  // outside regex mode, which isn't an example of anything. One combined
  // example covering both plain-text and regex usage, shown unconditionally,
  // so a first-time user sees regex is even an option without having to find
  // the .* toggle first.
  function updatePlaceholder(): void {
    input.placeholder = t('log.searchPlaceholder', { pattern: config.examplePattern ?? DEFAULT_EXAMPLE_PATTERN });
  }
  updatePlaceholder();

  function isSearchActive(): boolean {
    return input.value !== '';
  }

  function updateCountLabel(): void {
    count.textContent = !isSearchActive()
      ? ''
      : matches.length === 0
        ? '0/0'
        : currentIndex === -1
          ? t('log.found', { count: matches.length })
          : `${currentIndex + 1}/${matches.length}`;
    prevButton.disabled = matches.length === 0;
    nextButton.disabled = matches.length === 0;
    // Unlike Prev/Next (which navigate live matches specifically),
    // "Search" also doubles as the trigger for an archive-only search
    // (SRS FR-22) -- must stay enabled whenever there's a query at all,
    // even with zero live matches, or an archive-connected panel would
    // have no way to look up an archive-only match by mouse.
    searchButton.disabled = !isSearchActive();
  }

  /** Renders archived-search results (SRS FR-22..FR-24) as a plain,
   *  read-only list -- never wired into revealMatch()/the gutter/Prev-Next,
   *  since archived content isn't in the live target `<textarea>` at all
   *  (see DESIGN.md). `null` hides the list entirely (empty query, or no
   *  onSearchArchive configured for this panel).
   *
   *  Lines identical to a CURRENT live match are filtered out first:
   *  `helpers.ts`'s `appendLogPanelLine()` now hands every line to the
   *  archive as it arrives (rather than only what it later trims away), so
   *  the archive legitimately contains what's still on screen -- without
   *  this filter every live match would also appear a second time in this
   *  list, which reads as a bug rather than as "also on disk". */
  function renderArchiveResults(result: { lines: string[]; truncated: boolean; error: string | null } | null): void {
    archiveResults.textContent = '';
    if (result === null) {
      archiveResults.hidden = true;
      return;
    }

    if (result.error !== null) {
      archiveResults.hidden = false;
      const note = document.createElement('div');
      note.className = 'ts-archive-results-note';
      note.textContent = t('log.archiveError', { message: String(result.error) });
      archiveResults.appendChild(note);
      return;
    }

    // One `.value` read, hoisted out of the loop -- the getter materializes
    // the whole buffer as a JS string each time it's called, so reading it
    // once per match instead would be N full-buffer copies.
    const value = target.value;
    const liveMatchLines = new Set(matches.map((line) => value.slice(line.start, line.end)));
    const archiveOnlyLines = result.lines.filter((line) => !liveMatchLines.has(line));
    if (archiveOnlyLines.length === 0) {
      archiveResults.hidden = true;
      return;
    }
    archiveResults.hidden = false;

    for (const line of archiveOnlyLines) {
      const item = document.createElement('div');
      item.className = 'ts-archive-results-item';
      item.textContent = line;
      archiveResults.appendChild(item);
    }
    if (result.truncated) {
      const note = document.createElement('div');
      note.className = 'ts-archive-results-note';
      note.textContent = t('log.archiveLimit', { count: archiveOnlyLines.length });
      archiveResults.appendChild(note);
    }
  }

  function hideArchiveResults(): void {
    lastArchiveSearchKey = null;
    renderArchiveResults(null);
  }

  /** Fire-and-forget -- called from goTo() (i.e. on every commit: Enter/
   *  Search button/Next/Prev), never on a keystroke. Memoized by
   *  (query, useRegex, caseSensitive) so repeated Next/Prev clicks for the
   *  same query don't re-read the archive's files each time. */
  function runArchiveSearch(): void {
    if (config.onSearchArchive === undefined) {
      return;
    }
    const query = input.value;
    if (query === '') {
      hideArchiveResults();
      return;
    }
    const key = `${query} ${regexCheckbox.checked} ${caseCheckbox.checked}`;
    if (key === lastArchiveSearchKey) {
      return;
    }
    lastArchiveSearchKey = key;
    config.onSearchArchive(query, regexCheckbox.checked, caseCheckbox.checked).then((result) => {
      if (key !== lastArchiveSearchKey) {
        return; // A newer search superseded this one while it was in flight.
      }
      renderArchiveResults(result);
    }).catch((error) => {
      console.error('textarea-search: archive search failed', error);
    });
  }

  /** Renders one tick per matching line, positioned proportionally to its
   *  offset in the full (unscrolled) content height -- a minimap, not a
   *  viewport-relative marker, so it never needs updating on scroll, only
   *  when matches or the target's own size/content height change. Every
   *  tick is clickable (jumps to that match, SRS FR-17.1) -- `pointer-
   *  events: auto` set per-tick in CSS overrides the gutter container's own
   *  `pointer-events: none` (which still keeps the REST of the gutter's
   *  strip click-through to the textarea/scrollbar underneath).
   *
   *  The CURRENT match's tick uses `currentMatchContentTop` -- the exact
   *  same line-wrap-aware measureOffsetTop() offset revealMatch() itself
   *  just scrolled to -- instead of the cheap `lineNumber * lineHeight`
   *  approximation every OTHER tick still uses. A real user report: for
   *  content with heavy line-wrapping (e.g. beautified ONVIF XML), the
   *  approximation and the actual scroll position it's supposed to depict
   *  visibly disagree -- recomputing it for every match on every keystroke
   *  would be too expensive (each call re-lays-out a mirror <div> with up to
   *  the full buffer's content), but reusing the one already computed for
   *  the single match actually being looked at is free. */
  function renderGutter(): void {
    gutter.textContent = '';
    if (matches.length === 0) {
      return;
    }

    const lineHeight = measureLineHeight(target);
    const totalHeight = Math.max(target.scrollHeight, 1);
    const gutterHeight = target.clientHeight;
    const lines = computeLines(target.value);

    matches.forEach((line, i) => {
      const topPx = i === currentIndex && currentMatchContentTop !== null
        ? (currentMatchContentTop * gutterHeight) / totalHeight
        : (lines.findIndex((l) => l.start === line.start) * lineHeight * gutterHeight) / totalHeight;
      const tick = document.createElement('div');
      tick.className = i === currentIndex ? 'ts-match-tick ts-match-tick-current' : 'ts-match-tick';
      tick.style.top = `${Math.max(0, Math.min(topPx, gutterHeight - 3))}px`;
      tick.title = t('log.matchTick', { index: i + 1, count: matches.length });
      tick.addEventListener('click', () => {
        commitToIndex(i);
        runArchiveSearch();
      });
      gutter.appendChild(tick);
    });
  }

  function revealMatch(index: number): void {
    const line = matches[index];
    if (line === undefined) {
      return;
    }

    // Two DELIBERATELY SEPARATE scroll concerns -- conflating them was the
    // reported bug (the panel could be scrolled out of the page's own
    // viewport entirely, so moving only the target's own internal
    // scrollTop was invisible/useless to the user):
    //  1. Is the target itself visible within the PAGE's own scroll
    //     (.disclosure-content, #control-panel, the window)? scrollIntoView()
    //     walks every scrollable ANCESTOR to answer this -- it does not
    //     touch the target's own internal scrollTop at all (that's a wholly
    //     separate property), so calling it first can't fight step 2 below.
    //     `block: 'nearest'` only moves an ancestor if the target isn't
    //     already sufficiently visible -- no jarring scroll on every commit
    //     when the panel's already on-screen.
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    // Native textarea selection is the highlight. Deliberately does NOT
    // call target.focus() -- this runs on every keystroke in the search
    // input (via runSearch()), and focusing the target would immediately
    // steal focus back out of that input, breaking the ability to type more
    // than one character. setSelectionRange() still records/shows the
    // selection (a slightly muted color while unfocused, the browser's own
    // inactive-selection styling) without moving focus anywhere.
    target.setSelectionRange(line.start, line.end);

    //  2. WHERE within the target's OWN internal scroll the matched line
    //     falls -- measureOffsetTop() accounts for line-wrapping (a naive
    //     "line index * line height" calculation, used here until this fix,
    //     silently assumed one logical `\n`-delimited line always renders as
    //     exactly one row, which is false for any long unwrapped line, e.g.
    //     a single fastJsonStringfy() debug entry -- see DESIGN.md).
    const lineHeight = measureLineHeight(target);
    const matchTop = measureOffsetTop(target, line.start);
    currentMatchContentTop = matchTop;
    const desiredScrollTop = matchTop - target.clientHeight / 2 + lineHeight / 2;
    target.scrollTop = Math.max(0, Math.min(desiredScrollTop, target.scrollHeight - target.clientHeight));
  }

  /** `preserveIndex`: true for a background refresh triggered by
   *  newly-appended content (notifyContentChanged()) -- tries to keep
   *  pointing at the same logical line (by its start offset) if it still
   *  exists. false for a direct result of the user changing the search
   *  criteria itself (typing, toggling Regex/Case, Escape) -- always resets
   *  to "not yet navigated" (`currentIndex = -1`), since the match set
   *  itself just changed. Neither case ever calls revealMatch() / touches
   *  the target's selection or scroll position -- see this file's own
   *  "Deferred reveal" note at the top and DESIGN.md for why: only an
   *  explicit commit (goTo(), via Enter/the Search button/Next/Prev) does
   *  that. */
  function runSearch(preserveIndex: boolean): void {
    const result = findMatchingLines(target.value, input.value, regexCheckbox.checked, caseCheckbox.checked);
    input.classList.toggle('ts-search-input-error', result.error !== null);
    input.title = result.error ?? '';

    const previousLineStart = preserveIndex && currentIndex >= 0 ? matches[currentIndex]?.start : undefined;
    matches = result.lines;

    currentIndex = matches.length === 0
      ? -1
      : previousLineStart === undefined
        ? -1
        : matches.findIndex((l) => l.start === previousLineStart);

    updateCountLabel();
    renderGutter();
  }

  /** The only place that ever calls revealMatch() -- i.e. the only place
   *  that ever moves the target's selection/scroll position. Shared by
   *  goTo() (Enter/Search button/Next/Prev) and a direct gutter-tick click
   *  (SRS FR-17.1) -- both are explicit commits in the same sense the
   *  "Deferred reveal" note at the top of this file describes. */
  function commitToIndex(index: number): void {
    currentIndex = index;
    revealMatch(currentIndex);
    updateCountLabel();
    renderGutter();
  }

  /** `currentIndex === -1` (nothing revealed yet, e.g. right after typing a
   *  fresh query) always lands on the first match regardless of direction,
   *  matching a typical browser find-bar's first Enter/Next press.
   *  Decoupled from the live-match early-return below (SRS FR-22): even
   *  with zero live matches, a commit must still be able to trigger an
   *  archive-only search. */
  function goTo(delta: 1 | -1): void {
    if (matches.length > 0) {
      commitToIndex(currentIndex === -1 ? 0 : (currentIndex + delta + matches.length) % matches.length);
    }
    runArchiveSearch();
  }

  input.addEventListener('input', () => {
    runSearch(false);
    hideArchiveResults();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      goTo(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      input.value = '';
      runSearch(false);
      hideArchiveResults();
    }
  });
  regexCheckbox.addEventListener('change', () => {
    runSearch(false);
    hideArchiveResults();
  });
  caseCheckbox.addEventListener('change', () => {
    runSearch(false);
    hideArchiveResults();
  });
  searchButton.addEventListener('click', () => goTo(1));
  nextButton.addEventListener('click', () => goTo(1));
  prevButton.addEventListener('click', () => goTo(-1));

  // FR-1 (revised v1.9): resuming is still a pure function of position
  // (FR-2), but PAUSING now also requires recent real user input. Real bug,
  // reproduced live on a TID-A801 (192.168.44.33) streaming one ONVIF
  // metadata frame per video frame into an open #onvif_info: helpers.ts now
  // defers the auto-scroll-to-bottom to the next animation frame (FR-12.8 --
  // a synchronous scrollHeight read per appended line froze the page), so
  // the browser's own content-change-driven 'scroll' events (front trim,
  // growth) land while the view is momentarily not at the bottom. Treated as
  // a user scroll-up, they latched the panel into "paused" forever -- which
  // both stopped following new lines and made appendLogPanelLine() read
  // scrollTop (a forced layout) on every line again.
  let lastUserScrollIntentAt = -Infinity;
  const markUserScrollIntent = (): void => {
    lastUserScrollIntentAt = performance.now();
  };
  ['wheel', 'touchmove', 'pointerdown', 'keydown'].forEach((type) => {
    target.addEventListener(type, markUserScrollIntent, { passive: true });
  });
  target.addEventListener('scroll', () => {
    if (isNearBottom(target)) {
      scrollPositionPaused = false;
      // Arriving at the bottom consumes the intent: otherwise a content-
      // driven 'scroll' event within the next window (e.g. right after the
      // user wheel-scrolled back down) would re-pause it immediately.
      lastUserScrollIntentAt = -Infinity;
    } else if (performance.now() - lastUserScrollIntentAt < USER_SCROLL_INTENT_WINDOW_MS) {
      scrollPositionPaused = true;
    }
  });

  // A manual selection (Ctrl+A, drag-select, double-click-to-select-word) is
  // ALSO a "don't disturb this" signal, same as scrolling away or an active
  // search -- real user report: Ctrl+A immediately followed by Ctrl+C copied
  // nothing/wrong content while a panel was actively streaming (Use
  // checked), because appendLogPanelLine()'s `el.value = next` reassignment
  // (running on every incoming line) collapses any selection the instant it
  // isn't explicitly restored, and shouldAutoScrollToBottom() previously had
  // no way to know a selection even existed while sitting at the bottom
  // (not scrolled away) with no search active -- the exact state the user's
  // textarea is normally in. The native 'select' event fires for every
  // selection change on a form control, including collapsing back to a
  // caret (start === end), so this needs no separate "selection cleared"
  // handling of its own.
  target.addEventListener('select', () => {
    hasManualSelection = target.selectionStart !== target.selectionEnd;
  });

  // Keeps the gutter's proportions correct across the textarea's own
  // `resize: vertical` handle -- clientHeight changes there aren't
  // accompanied by any 'resize'/'scroll' event this component already
  // listens for.
  const resizeObserver = new ResizeObserver(() => renderGutter());
  resizeObserver.observe(target);

  const stopLocaleUpdates = onLocaleChanged(() => {
    updatePlaceholder();
    updateCountLabel();
    renderGutter();
  });

  container.dataset.textareaSearchMounted = 'true';

  const controller: TextareaSearchController = {
    shouldAutoScrollToBottom: () => !scrollPositionPaused && !isSearchActive() && !hasManualSelection,
    // Throttled, not run synchronously on every call: this fires on EVERY
    // appended line (helpers.ts's scrollbottom()/scrollbottomrtsp()/
    // scrollbottomonvif() call it unconditionally), and runSearch() is an
    // O(buffer size) regex pass over the whole target value plus a full
    // gutter re-render. For a high-frequency source (e.g. one ONVIF
    // metadata frame per video frame) with a search query left active, that
    // re-scan re-ran on every single frame against a buffer allowed to grow
    // up to LOG_PANEL_PAUSED_MAX_CHARS (helpers.ts) while paused -- a real
    // user report of the browser slowing down/crashing while searching a
    // busy panel traced to exactly this compounding cost, not a memory leak
    // in the buffer-size cap itself (which was already bounded). Coalescing
    // rapid calls into at most one actual refresh per
    // NOTIFY_CONTENT_CHANGED_THROTTLE_MS keeps the match list/gutter
    // "eventually" in sync (imperceptible lag for a human reading text)
    // without scaling the recompute cost with the incoming frame rate.
    notifyContentChanged: () => {
      if (!isSearchActive() || notifyContentChangedTimer !== null) {
        return;
      }
      notifyContentChangedTimer = setTimeout(() => {
        notifyContentChangedTimer = null;
        runSearch(true);
      }, NOTIFY_CONTENT_CHANGED_THROTTLE_MS);
    },
    destroy: () => {
      delete container.dataset.textareaSearchMounted;
      controllersByTargetId.delete(config.targetId);
      resizeObserver.disconnect();
      stopLocaleUpdates();
      if (notifyContentChangedTimer !== null) {
        clearTimeout(notifyContentChangedTimer);
      }
    },
  };
  controllersByTargetId.set(config.targetId, controller);
  return controller;
}
