// Player keyboard shortcuts -- SRS FR-6.16 (ROADMAP F20). Each key clicks the
// page's own button, so a key can do nothing the button would not do in the
// current player state (disabled buttons stay disabled).

/** Elements that use the arrow keys (and typing) themselves. */
const OWN_KEYS = 'input, select, textarea, [contenteditable=""], [contenteditable="true"], webview, ' +
  '[role="tab"], [role="slider"], [role="radio"], [role="gridcell"], [role="listbox"], [role="menu"]';
/** Elements Space already activates. */
const SPACE_ACTIVATED = 'button, summary, a[href], [role="button"], [tabindex="0"]';

function clickFirstEnabled(ids: string[]): boolean {
  for (const id of ids) {
    const button = document.getElementById(id) as HTMLButtonElement | null;
    if (button !== null && !button.disabled) {
      button.click();
      return true;
    }
  }
  return false;
}

function isModalOpen(): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('.modal-popup')).some((modal) => modal.style.display === 'block');
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target !== null && target.closest(OWN_KEYS) !== null) return;
  if (isModalOpen()) return;

  let handled = false;
  if (event.code === 'Space') {
    if (target !== null && target.closest(SPACE_ACTIVATED) !== null) return;
    // Pause while playing, resume while paused, play while stopped.
    handled = event.repeat || clickFirstEnabled(['pause_button', 'resume_button', 'play_button']);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const transport = document.getElementById('playback_transport');
    if (transport === null || transport.hidden) return; // Playback only
    handled = clickFirstEnabled([event.key === 'ArrowLeft' ? 'backward' : 'forward']);
  } else if (event.code === 'KeyF' && !event.repeat) {
    // By key position, so it also works with a Korean input mode.
    handled = clickFirstEnabled(['fullscreen']);
  }
  // Space and the arrows would scroll the page too.
  if (handled) event.preventDefault();
}

export function setupShortcuts(): void {
  document.addEventListener('keydown', onKeyDown);
}
