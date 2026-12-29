// Log dock -- SRS FR-2.8, docs/window-ui/DESIGN.md "FR-2.8: Log dock".
// Requested directly by the user: the four log panels made #control-panel
// far too long, while row (landscape) layout left empty space around the
// video. They now live in #log_dock under the video, inside #stage.
//
// The panels are still the same four <details> (ids unchanged, mounted by
// debugPanels.ts's mountDisclosure()); window.html gives them
// name="log-dock" so the browser keeps at most one open, and
// split-layout.css lays their <summary>s out as a tab row. This module only
// adds what CSS can't:
//  - #stage.log-dock-open while any panel is open (dock gets its height,
//    the resize handle shows);
//  - --log-dock-tabs-height, so the open panel's content starts below the
//    tab row however it wraps;
//  - the dock height: automatic until the user drags #log_dock_drag, then
//    the dragged height, clamped to #stage and persisted to localStorage;
//  - an unread-line badge on each closed tab.

const PANELS: ReadonlyArray<{ detailsId: string; targetId: string }> = [
  { detailsId: 'debug_disclosure', targetId: 'debug' },
  { detailsId: 'discovery_disclosure', targetId: 'result' },
  { detailsId: 'rtsp_disclosure', targetId: 'rtsp' },
  { detailsId: 'onvif_disclosure', targetId: 'onvif_info' },
];

const HEIGHT_STORAGE_KEY = 'wisenet-log-dock-height';
const DEFAULT_HEIGHT_PX = 320;
const MIN_HEIGHT_PX = 160;
/** Row mode: the video keeps at least this much of #stage. */
const MIN_VIDEO_HEIGHT_PX = 160;
const BADGE_MAX = 999;

interface PanelEntry {
  details: HTMLDetailsElement;
  badge: HTMLElement;
  unread: number;
}

const panels = new Map<string, PanelEntry>();
let badgeFrame = 0;

/** The user's dragged height, or null when they never dragged (auto). */
function loadHeight(): number | null {
  try {
    const raw = localStorage.getItem(HEIGHT_STORAGE_KEY);
    const value = Number(raw);
    return raw !== null && Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function saveHeight(value: number): void {
  try {
    localStorage.setItem(HEIGHT_STORAGE_KEY, String(Math.round(value)));
  } catch {
    // Best-effort, same as dynamicLayout.ts's ratio persistence.
  }
}

function renderBadges(): void {
  badgeFrame = 0;
  panels.forEach((entry) => {
    if (entry.unread === 0 || entry.details.open) {
      entry.badge.hidden = true;
      return;
    }
    entry.badge.hidden = false;
    entry.badge.textContent = entry.unread > BADGE_MAX ? `${BADGE_MAX}+` : String(entry.unread);
  });
}

/** Called for every appended log line (helpers.ts's appendLogPanelLine(),
 *  which every #result line goes through too since FR-12.10). O(1); the badge DOM is updated at
 *  most once per animation frame. */
export function noteLogPanelAppend(targetId: string): void {
  const entry = panels.get(targetId);
  if (entry === undefined || entry.details.open) {
    return;
  }
  entry.unread += 1;
  if (badgeFrame === 0) {
    badgeFrame = requestAnimationFrame(renderBadges);
  }
}

export function setupLogDock(): void {
  const stage = document.getElementById('stage') as HTMLElement | null;
  const dock = document.getElementById('log_dock') as HTMLElement | null;
  const handle = document.getElementById('log_dock_drag') as HTMLElement | null;
  const tabs = dock?.querySelector('.log-dock-tabs') as HTMLElement | null;
  if (stage === null || dock === null || handle === null || tabs === null) {
    return;
  }

  const isPortrait = (): boolean => document.getElementById('container')?.classList.contains('split-portrait') === true;
  // FR-2.9: the Playback timeline dock sits between the video and the log
  // dock in the same column; its height comes out of what the log dock gets.
  const playbackDock = document.getElementById('playback_dock') as HTMLElement | null;
  // FR-5.5: so does the channel grid's bar. (Hidden: height 0.)
  const gridBar = document.getElementById('channel_grid_bar') as HTMLElement | null;
  const playbackDockHeight = (): number => [playbackDock, gridBar].reduce((sum, dock) => sum + (dock?.getBoundingClientRect().height ?? 0), 0);

  // null = auto: until the user drags, the dock takes whatever height the
  // video leaves unused. In a narrow row-mode column the video is
  // width-limited, so a fixed default left empty space around the video
  // while the log got only a few lines (seen in the extension window).
  let height: number | null = loadHeight();

  function autoHeight(): number {
    const panel = document.getElementById('video-panel');
    const video = panel?.querySelector('#channel_grid:not([hidden]), .video:not([hidden])') as HTMLElement | null;
    if (isPortrait() || panel === null || video === null) {
      return DEFAULT_HEIGHT_PX;
    }
    const aspect = Number(getComputedStyle(video).getPropertyValue('--video-aspect')) || 16 / 9;
    const panelStyle = getComputedStyle(panel);
    const contentWidth = panel.clientWidth - parseFloat(panelStyle.paddingLeft) - parseFloat(panelStyle.paddingRight);
    const videoPanelHeight = contentWidth / aspect + 2 + parseFloat(panelStyle.paddingTop) + parseFloat(panelStyle.paddingBottom);
    // #stage minus the width-limited video, the timeline dock, the handle and the dock's margin.
    return Math.max(DEFAULT_HEIGHT_PX, stage!.clientHeight - videoPanelHeight - playbackDockHeight() - handle!.offsetHeight - 10);
  }

  /** Clamps to what #stage can give: in row mode the video keeps
   *  MIN_VIDEO_HEIGHT_PX; in column mode #stage is content-sized, so only
   *  the viewport bounds it. */
  function clampHeight(value: number): number {
    const available = isPortrait()
      ? window.innerHeight * 0.8
      : stage!.clientHeight - MIN_VIDEO_HEIGHT_PX - playbackDockHeight() - handle!.offsetHeight - 10;
    return Math.round(Math.max(MIN_HEIGHT_PX, Math.min(value, Math.max(MIN_HEIGHT_PX, available))));
  }

  function applyHeight(): void {
    stage!.style.setProperty('--log-dock-height', `${clampHeight(height ?? autoHeight())}px`);
  }

  function syncOpenState(): void {
    const anyOpen = [...panels.values()].some((entry) => entry.details.open);
    stage!.classList.toggle('log-dock-open', anyOpen);
    if (anyOpen) {
      applyHeight();
    }
  }

  for (const { detailsId, targetId } of PANELS) {
    const details = document.getElementById(detailsId) as HTMLDetailsElement | null;
    const title = details?.querySelector('summary .disclosure-title');
    if (details === null || title === null || title === undefined) {
      continue;
    }
    const badge = document.createElement('span');
    badge.className = 'log-dock-badge';
    badge.hidden = true;
    badge.setAttribute('aria-label', 'new lines');
    title.after(badge);
    const entry: PanelEntry = { details, badge, unread: 0 };
    panels.set(targetId, entry);
    details.addEventListener('toggle', () => {
      if (details.open) {
        entry.unread = 0;
        renderBadges();
      }
      syncOpenState();
    });
  }

  // #result needs no 'discover' listener any more: since FR-12.10 every
  // #result line (socket.ts's included, rerouted by debugPanels.ts's
  // installDiscoveryLogHooks()) goes through appendLogPanelLine(), which
  // already calls noteLogPanelAppend().

  new ResizeObserver(() => {
    dock.style.setProperty('--log-dock-tabs-height', `${tabs.offsetHeight}px`);
  }).observe(tabs);
  // Re-clamp (and re-derive the auto height) when #stage changes size, e.g.
  // a window resize or a #drag split change.
  const reapply = new ResizeObserver(() => {
    if (stage.classList.contains('log-dock-open')) {
      applyHeight();
    }
  });
  reapply.observe(stage);
  // ...and when the timeline dock appears, disappears or grows (a search
  // adds Rule rows, a row collapses). Hidden reports a 0x0 size, so showing
  // and hiding it both fire.
  if (playbackDock !== null) {
    reapply.observe(playbackDock);
  }
  if (gridBar !== null) {
    reapply.observe(gridBar);
  }

  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const startHeight = dock.getBoundingClientRect().height;
    const onMove = (move: PointerEvent): void => {
      // Dragging up grows the dock.
      height = clampHeight(startHeight + (startY - move.clientY));
      applyHeight();
    };
    const onUp = (): void => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      if (height !== null) {
        saveHeight(height);
      }
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  });

  syncOpenState();
}
