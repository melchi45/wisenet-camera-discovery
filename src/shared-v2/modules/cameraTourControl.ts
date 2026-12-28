// The camera tour's buttons in the discovery list -- SRS FR-2.17 (ROADMAP
// F29). The rules are in cameraTour.ts.

import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import { CameraTour } from './cameraTour';
import { connectCamera, getConnectionPhase, setRecentDevicesPaused, subscribeConnectionFailure } from './connectionPanel';
import { setMessagesQuiet } from './modals';
import { state } from './state';

declare var RTSPOverWebSocketPlayState: any;

const INTERVAL_KEY = 'wisenet-tour-interval';
const TICK_MS = 250;
/** Using one of these means that the user takes over. */
const TAKES_OVER = '#camera_connect, #camera_disconnect, #play_button, #stop_button, #pause_button, #go_live, #play_type_toggle';

type Row = string[];

let timer: ReturnType<typeof setInterval> | null = null;
let selectRow: (row: Row) => void = () => {};

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const interval = (): number => Number(byId<HTMLSelectElement>('tour_interval').value) * 1000;

const tour = new CameraTour<Row>({
  connect(row) {
    selectRow(row);
    connectCamera();
  },
  // The previous camera's stream still counts as PLAYING until it has stopped.
  isPlaying: () => getConnectionPhase() === 'connected' && state.getSelectedPlayer()?.readyState === RTSPOverWebSocketPlayState?.PLAYING,
  onChange: render,
});

function render(): void {
  translateElement(byId('discovery_tour'), tour.running ? 'tour.stop' : 'tour.start');
  byId('discovery_tour').setAttribute('aria-pressed', String(tour.running));
  if (!tour.running && timer !== null) {
    clearInterval(timer);
    timer = null;
    setRecentDevicesPaused(false);
    setMessagesQuiet(false);
  }
  const refused = tour.refusedCount > 0 ? t('tour.refused', { count: tour.refusedCount }) : '';
  const row = tour.current;
  const position = tour.running && row !== undefined
    ? t('tour.position', { position: tour.position, total: tour.total, device: row[0] ? `${row[0]} (${row[1]})` : row[1] }) : '';
  const status = byId('tour_status');
  status.textContent = [position, refused].filter((text) => text !== '').join(' · ');
  status.hidden = status.textContent === '';
}

function start(rows: Row[]): void {
  // Live only: a camera has no recording at another camera's Selected Time.
  const live = byId<HTMLInputElement>('live_radio');
  if (!live.checked) live.click();
  setRecentDevicesPaused(true); // or the tour would replace the user's own
  setMessagesQuiet(true); // the connection card still says why a camera failed
  timer = setInterval(() => {
    // Another device was chosen in the list, a chip, or the Hostname field.
    if (byId<HTMLInputElement>('hostname').value.trim() !== tour.current?.[1]) tour.stop();
    else tour.tick();
  }, TICK_MS);
  tour.start(rows, interval());
}

/** `listed`: the rows the discovery list shows now. */
export function setupCameraTour(listed: () => Row[], select: (row: Row) => void): void {
  selectRow = select;
  const choice = byId<HTMLSelectElement>('tour_interval');
  let stored: string | null = null;
  try { stored = localStorage.getItem(INTERVAL_KEY); } catch { /* storage blocked */ }
  if (Array.from(choice.options).some((option) => option.value === stored)) choice.value = stored!;
  choice.addEventListener('change', () => {
    tour.setInterval(interval());
    try { localStorage.setItem(INTERVAL_KEY, choice.value); } catch { /* storage blocked */ }
  });
  byId('discovery_tour').addEventListener('click', () => {
    if (tour.running) tour.stop();
    else start(listed());
  });
  document.addEventListener('click', (event) => {
    if (tour.running && (event.target as Element | null)?.closest?.(TAKES_OVER)) tour.stop();
  }, true);
  subscribeConnectionFailure((errorCode) => tour.onFailure(errorCode));
  onLocaleChanged(render);
}

export function stopCameraTour(): void {
  if (tour.running) tour.stop();
}

export function isTourRunning(): boolean {
  return tour.running;
}
