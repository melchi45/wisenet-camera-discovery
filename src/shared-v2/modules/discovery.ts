// Discovery result panel (table + Star Topology) -- SRS FR-2. Satisfies
// docs/star-topology/'s SRS too (grouping/search-drilldown behavior),
// reimplemented fresh here rather than copied -- see docs/window-ui/DESIGN.md.

import { DataSet, Network } from 'vis-network/standalone';
import { state, TOPOLOGY_GROUP_COLORS, TOPOLOGY_GROUP_COLUMN } from './state';
import { onPlayerSelect } from './session';
import { applyConnectionTargetChange } from './connectionChange';
import { on_change_use_sunapi_client } from './device';
import { appendDiscoveryLogLine } from './helpers';
import { setDeviceSelectionHandler } from './connectionPanel';
import { csvFileName, downloadCsv, downloadText, fileName } from './discoveryExport';
import { setupAccountCheck } from './accountCheckControl';
import type { CheckTarget } from './deviceCheck';
import { setupDeviceCheck } from './deviceCheckDialog';
import { checklistText, setupChecklist } from './checklistDialog';
import { setupFloorPlan } from './floorPlanDialog';
import { setupOutages } from './outageDialog';
import { setupSiteStatus } from './siteStatusDialog';
import { isTourRunning, setupCameraTour } from './cameraTourControl';
import { connectRow, restoreTypedAccount, setupSavedAccountLogin } from './savedAccountLogin';
import { setupIpRange } from './ipRangeDialog';
import { openOnvifLive } from './onvifLiveDialog';
import { otherOnvifDevice, otherOnvifRows, renderOnvifStatus, setOnvifChangeHandler } from './onvifDevices';
import { setupMultiView, type ConnectionTarget } from './multiViewDialog';
import { isRecorder, readChannels, renderChannelRow, setupNvrChannels, toggleChannels } from './nvrChannels';
import { buildReportHtml, findDeviceDetails, findNewerFirmware, type ReportRow } from './installationReport';
import { getLocale, onLocaleChanged, t, translateAttribute } from '../../component/i18n/i18n';
import { DEFAULT_IP, DiscoveryChecks, parseRememberedDevices } from './discoveryChecks';
import { getSavedDevices, openSavedDeviceDialog, setupSavedDevices } from './savedDevicesDialog';
import { findSaved, isSameDevice, sitesOf, type SavedDevice } from './savedDevices';
import { toCsv } from '../../nodejs/csv';

declare var IS_EXTENSION: boolean;
declare var chrome: any;

// ---------------------------------------------------------------------
// FR-2.5: device selection, shared by the table row click and topology
// leaf-node click handlers.
// ---------------------------------------------------------------------
export function applyDiscoveredDeviceSelection(row_data: string[]): void {
  // FR-4.11: previously just `if (player.isplay) player.stop()` here -- the
  // element then kept its internal StreamPlayer bound to the previous
  // device's sunapiClient (RTSP digest computed by the OLD camera), and a
  // selecting .33 after .32 and pressing Play still connected to .32
  // (reported directly by the user). The helper stops a Playing/Paused
  // stream, discards the stale StreamPlayer and applies the writes below;
  // the user presses Play again to connect to the new device.
  // SUNAPI is still turned Off here (legacy behavior), so no re-init.
  applyConnectionTargetChange(() => {
    restoreTypedAccount();
    applyDiscoveredDeviceFields(row_data);
  }, { reinitSunapi: false });
}

/** By IP address: what each device says it is (`DEVICE_TYPE` of src/sunapi/protocol.ts). */
const toldTypes = new Map<string, number>();

/** The device type was set by selecting a recorder, not by the user. */
let isTypeFromRow = false;

/** FR-2.23: a recorder plays only as one, and the next camera only as a camera, on its first channel. */
function applyDeviceType(row: string[]): void {
  const recorder = isRecorder(toldTypes.get(row[1]), row[0]);
  if (!recorder && !isTypeFromRow) return;
  const type = recorder ? 'nvr' : 'camera';
  const select = document.getElementById('device_type') as HTMLSelectElement;
  if (recorder && select.value === type) return; // perhaps the user's own choice
  select.value = type;
  state.getSelectedPlayer().device = type;
  isTypeFromRow = recorder;
  if (!recorder) applyChannel(1);
}

function applyChannel(channel: number): void {
  (document.getElementById('channel') as HTMLInputElement).value = String(channel);
  state.getSelectedPlayer().channel = channel;
}

/** FR-2.23: a channel of a recorder, Live, with the login of its row. */
function playRecorderChannel(row: string[], channel: number): void {
  const live = document.getElementById('live_radio') as HTMLInputElement;
  if (!live.checked) live.click();
  void connectRow(row, () => {
    const tr = Array.from(document.querySelectorAll<HTMLTableRowElement>('#datatable tbody tr:not(.channel-row)')).find((one) => one.cells[1].textContent === row[1]);
    if (tr?.classList.contains('selected')) applyDiscoveredDeviceSelection(row); // ends its other channel
    else if (tr !== undefined) selectRow(tr);
    applyChannel(channel);
  });
}

/** Where a row's camera is connected to. */
function connectionTargetOf(row_data: string[]): ConnectionTarget {
  // In the extension, the selected device's own advertised port
  // (row_data[3]) is the default -- unchanged. Outside it, FR-4.10 locks
  // the connection scheme to document.location.protocol, so the port
  // needs the same lock: default to 80/443 for that locked scheme instead
  // of whatever port the device itself advertises (a device on a
  // non-standard HTTPS port would otherwise leave `player.port` set to
  // that port while the scheme is forced to HTTP, or vice versa).
  // Requested directly by the user.
  const pageHttps = document.location.protocol === 'https:';
  return {
    host: row_data[1],
    port: IS_EXTENSION ? row_data[3] : (pageHttps ? '443' : '80'),
    https: IS_EXTENSION ? row_data[5] === 'https' : pageHttps,
  };
}

function applyDiscoveredDeviceFields(row_data: string[]): void {
  const player = state.getSelectedPlayer();

  const sunapiCheckbox = document.getElementById('use_sunapi_client_checkbox') as HTMLInputElement;
  if (sunapiCheckbox.checked === true) {
    sunapiCheckbox.checked = false;
    // FR-4.11: run the SUNAPI switch's own full Off branch, not just
    // `player.sunapiClient = null` -- found live (.32 -> .33): without it the
    // previous device's SIP `sipcall&action=check` poll kept running every
    // 500ms against .32, and the Channel/Profile widgets + Video Source list
    // kept showing .32's profiles (2560x1920) for the newly selected .33.
    on_change_use_sunapi_client();
  }
  const isAndroidCheckbox = document.getElementById('is_android') as HTMLInputElement;
  if (isAndroidCheckbox.checked === true) {
    player.android = false;
    isAndroidCheckbox.checked = false;
  }

  (document.getElementById('hostname') as HTMLInputElement).value = row_data[1];
  player.hostname = row_data[1];
  const { port: lockedPort } = connectionTargetOf(row_data);
  (document.getElementById('port') as HTMLInputElement).value = lockedPort;
  player.port = lockedPort;

  // row_data[5] is the discovered device's Protocol ("http"/"https"). Set
  // directly (not via .click()) so changehttptype()'s 80/443 default-port
  // side effect doesn't immediately overwrite the real discovered port set
  // just above.
  //
  // Outside the extension, device.ts's setupDevice() locks (and disables)
  // these same two radios to document.location.protocol -- `disabled`
  // only blocks user clicks, not a scripted `.checked` assignment, so
  // without this guard selecting any discovered device silently flipped
  // the "locked" toggle to whatever that device happened to advertise,
  // defeating the lock (and looking like it was backwards, since a device
  // advertising the opposite scheme from the page's own would flip it the
  // instant a row was clicked). Reported directly by the user.
  const isHttps = row_data[5] === 'https';
  if (IS_EXTENSION) {
    (document.getElementById('https_radio') as HTMLInputElement).checked = isHttps;
    (document.getElementById('http_radio') as HTMLInputElement).checked = !isHttps;
    // Not only the radios: the stream connection reads the player's own flag,
    // and the port alone doesn't tell (onchangeport()).
    player.https = isHttps;
  }
  (document.getElementById('use_native_tls_proxy_checkbox') as HTMLInputElement).checked = isHttps;

  applyDeviceType(row_data);

  (document.getElementById('webviewer') as any).src = row_data[4];
  (document.getElementById('web') as HTMLButtonElement).disabled = false;
}

// ---------------------------------------------------------------------
// FR-2.4: adding a discovered device.
// ---------------------------------------------------------------------
export function addDiscoveredDeviceRow(data: any): void {
  reportToChecks(data); // every answer, also of a listed IP: that is how a conflict shows
  if (data.OutsideSubnet === true) outsideSubnetIps.add(data.IPAddress);
  else outsideSubnetIps.delete(data.IPAddress);
  if (typeof data.Model === 'number') toldTypes.set(data.IPAddress, data.Model);
  updateToldFlag(noPasswordIps, data.IPAddress, data.NoPassword);
  updateToldFlag(unencryptedWebIps, data.IPAddress, data.UnencryptedWeb);
  // FR-2.13: the device's own answer replaces the saved entry shown for it,
  // also when it answers from another address now.
  removeUndiscoveredRows({ ip: data.IPAddress, mac: String(data.MACAddress ?? '') });
  const pk = data.IPAddress;
  const exists = state.dataSet.some((row) => row[1] === pk);
  if (!exists) {
    state.dataSet.push([data.DeviceName, data.IPAddress, data.MACAddress, data.Port, data.URL, data.Protocol]);
    renderDiscoveryTable();
    if (state.discoveryViewType === 'topology') renderDiscoveryTopology();
    renderOnvifStatus();
  } else {
    updateRowFlags();
  }
}

// ---------------------------------------------------------------------
// FR-2.13: saved devices (savedDevices.ts, savedDevicesDialog.ts).
// ---------------------------------------------------------------------
/** IPs of rows that are only in the list because they are saved. */
const undiscoveredIps = new Set<string>();
/** '' all, 'saved', or 'site:<name>'. */
let siteFilter = '';

function removeUndiscoveredRows(device: { ip: string; mac: string }): void {
  state.dataSet = state.dataSet.filter((row) => {
    const replaced = undiscoveredIps.has(row[1]) && (row[1] === device.ip || isSameDevice({ ip: row[1], mac: row[2] }, device));
    if (replaced) undiscoveredIps.delete(row[1]);
    return !replaced;
  });
}

function savedFor(row: string[]): SavedDevice | undefined {
  return findSaved(getSavedDevices(), { ip: row[1], mac: String(row[2] ?? '') });
}

/** Lists the saved devices nothing has answered for, and drops removed ones. */
function syncSavedRows(): void {
  state.dataSet = state.dataSet.filter((row) => !undiscoveredIps.has(row[1]));
  undiscoveredIps.clear();
  getSavedDevices().forEach((device) => {
    if (state.dataSet.some((row) => row[1] === device.ip || isSameDevice({ ip: row[1], mac: String(row[2] ?? '') }, device))) return;
    state.dataSet.push([device.name, device.ip, device.mac, device.port, device.url, device.protocol]);
    undiscoveredIps.add(device.ip);
  });
}

/** The Site selector: only there once a device is saved. */
function renderSiteFilter(): void {
  const saved = getSavedDevices();
  const select = document.getElementById('discovery_site') as HTMLSelectElement;
  const options: [string, string][] = [
    ['', t('saved.all')], ['saved', t('saved.only')], ...sitesOf(saved).map((site): [string, string] => ['site:' + site, site]),
  ];
  if (!options.some(([value]) => value === siteFilter) || saved.length === 0) siteFilter = '';
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value, false, value === siteFilter)));
  document.getElementById('discovery_site_wrap')!.hidden = saved.length === 0;
}

function onSavedDevicesChanged(): void {
  renderSiteFilter();
  syncSavedRows();
  renderDiscoveryTable();
  renderOnvifStatus();
  if (state.discoveryViewType === 'topology') renderDiscoveryTopology();
}

function saveRow(row: string[]): void {
  openSavedDeviceDialog({
    name: row[0] ?? '', ip: row[1], mac: String(row[2] ?? ''), port: String(row[3] ?? ''), url: row[4] ?? '',
    protocol: row[5] === 'https' ? 'https' : 'http', site: '', note: '',
  });
}

// ---------------------------------------------------------------------
// FR-2.12: list checks (rules in discoveryChecks.ts).
// ---------------------------------------------------------------------
/** Told per answer by the native host / example server. */
const outsideSubnetIps = new Set<string>();
/** Told by the device itself, in an extended reply only. */
const noPasswordIps = new Set<string>();
const unencryptedWebIps = new Set<string>();

/** An answer that doesn't tell keeps what an earlier one told. */
function updateToldFlag(ips: Set<string>, ip: string, told: unknown): void {
  if (told === true) ips.add(ip);
  else if (told === false) ips.delete(ip);
}

const REMEMBERED_DEVICES_KEY = 'wisenet-discovery-devices';
/** Answers of one round arrive within a few seconds of the first. */
const CHECKS_SETTLE_MS = 10000;

let checks: DiscoveryChecks | null = null;
let checksSettled = false;

function reportToChecks(data: any): void {
  if (checks === null) {
    let stored: string | null = null;
    try { stored = localStorage.getItem(REMEMBERED_DEVICES_KEY); } catch { /* storage blocked */ }
    checks = new DiscoveryChecks(parseRememberedDevices(stored));
    setTimeout(() => {
      checksSettled = true;
      rememberDevices();
      renderMissingDevices();
    }, CHECKS_SETTLE_MS);
  }
  checks.report({ name: data.DeviceName, ip: data.IPAddress, mac: data.MACAddress });
  if (checksSettled) {
    rememberDevices();
    renderMissingDevices();
  }
}

function rememberDevices(): void {
  try {
    localStorage.setItem(REMEMBERED_DEVICES_KEY, JSON.stringify(checks!.toRemember()));
  } catch { /* storage blocked or full: only the next comparison is lost */ }
}

function renderMissingDevices(): void {
  const element = document.getElementById('discovery_missing')!;
  const missing = checks === null ? [] : checks.missing();
  element.hidden = missing.length === 0;
  const names = missing.map((device) => (device.name === '' ? device.ip : `${device.name} (${device.ip})`));
  const text = missing.length === 0 ? '' :
    t('list.missing', { count: missing.length, devices: names.slice(0, 5).join(', ') + (names.length > 5 ? ', …' : '') });
  // Only on a change: the element is a live region.
  if (element.textContent !== text) element.textContent = text;
  element.title = names.join('\n');
}

interface FlagText {
  kind: 'onvif' | 'no-password' | 'conflict' | 'outside' | 'default-ip' | 'new' | 'not-found' | 'site';
  label: string;
  title: string;
}

function flagTexts(row: string[]): FlagText[] {
  const other = otherOnvifDevice(row[1]);
  if (other !== null) return [{ kind: 'onvif', label: 'ONVIF', title: [t('onvif.heading'), other.model].filter(Boolean).join(' · ') }];
  const texts: FlagText[] = [];
  const saved = savedFor(row);
  if (saved !== undefined && saved.site !== '') {
    texts.push({ kind: 'site', label: saved.site, title: saved.note === '' ? t('saved.site') : saved.note });
  }
  if (undiscoveredIps.has(row[1])) {
    texts.push({ kind: 'not-found', label: t('saved.notFound'), title: t('saved.notFoundTitle') });
    return texts;
  }
  if (noPasswordIps.has(row[1])) {
    texts.push({ kind: 'no-password', label: t('list.noPassword'), title: t('list.noPasswordTitle') });
  }
  if (outsideSubnetIps.has(row[1])) {
    texts.push({ kind: 'outside', label: t('list.outside'), title: t('list.outsideTitle') });
  }
  if (checks === null) return texts;
  const flags = checks.flags({ name: row[0], ip: row[1], mac: row[2] });
  if (flags.conflictsWith.length > 0) {
    texts.push({ kind: 'conflict', label: t('list.conflict'), title: t('list.conflictTitle', { devices: flags.conflictsWith.join(', ') }) });
  }
  if (flags.isDefaultIp) {
    texts.push({ kind: 'default-ip', label: t('list.defaultIp'), title: t('list.defaultIpTitle', { ip: DEFAULT_IP }) });
  }
  if (flags.isNew) {
    texts.push({ kind: 'new', label: t('list.new'), title: t('list.newTitle') });
  }
  return texts;
}

/** Badges in the Name cell. Like the row actions, their text comes from CSS
 *  (`data-label`), so the cell's textContent stays the device name. */
function applyRowFlags(tr: HTMLTableRowElement, row: string[]): void {
  const cell = tr.cells[0];
  cell.querySelectorAll('.discovery-flag').forEach((badge) => badge.remove());
  flagTexts(row).forEach((flag) => {
    const badge = document.createElement('span');
    badge.className = `discovery-flag discovery-flag-${flag.kind}`;
    badge.dataset.label = flag.label;
    badge.title = flag.title;
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', `${flag.label}. ${flag.title}`);
    cell.append(badge);
  });
  tr.classList.toggle('row-not-found', undiscoveredIps.has(row[1]));
  const save = tr.querySelector<HTMLElement>('.row-save');
  if (save !== null) {
    const isSaved = savedFor(row) !== undefined;
    save.classList.toggle('is-saved', isSaved);
    translateAttribute(save, 'title', isSaved ? 'saved.edit' : 'saved.save');
    translateAttribute(save, 'aria-label', isSaved ? 'saved.edit' : 'saved.save');
  }
}

/** In place, not renderDiscoveryTable(): a rebuild would drop the selection. */
function updateRowFlags(): void {
  document.querySelectorAll<HTMLTableRowElement>('#datatable tbody tr:not(.channel-row)').forEach((tr) => applyRowFlags(tr, rowData(tr)));
}

// ---------------------------------------------------------------------
// FR-2.2: table sort/render.
// ---------------------------------------------------------------------
/** The search text (row cells, saved site and note) and the Site selector. */
function isRowVisible(row: string[]): boolean {
  const saved = savedFor(row);
  if (siteFilter !== '' && (saved === undefined || (siteFilter !== 'saved' && siteFilter !== 'site:' + saved.site))) return false;
  if (state.discoverySearchText === '') return true;
  const other = otherOnvifDevice(row[1]);
  return [...row, saved?.site ?? '', saved?.note ?? '', ...(other === null ? [] : ['ONVIF', other.model])]
    .some((cell) => String(cell).toLowerCase().indexOf(state.discoverySearchText) !== -1);
}

/** The Wisenet cameras that the list shows: filters, then sort. What signs in,
 *  or tells about signing in, takes its cameras from here. */
function visibleRows(): string[][] {
  return filterAndSort(state.dataSet);
}

/** Everything the list shows, FR-2.19's devices included. Also what FR-2.11 exports. */
function shownRows(): string[][] {
  return filterAndSort([...state.dataSet, ...otherOnvifRows()]);
}

function filterAndSort(rows: string[][]): string[][] {
  const filtered = rows.filter(isRowVisible);

  const col = state.discoverySortColumn;
  const dir = state.discoverySortAscending ? 1 : -1;
  return filtered.sort((a, b) => String(a[col]).localeCompare(String(b[col]), undefined, { numeric: true }) * dir);
}

export function renderDiscoveryTable(): void {
  const filtered = shownRows();
  const isNoCamera = !filtered.some((row) => otherOnvifDevice(row[1]) === null);

  const tbody = document.querySelector('#datatable tbody')!;
  tbody.replaceChildren();
  filtered.forEach((row, index) => {
    const tr = document.createElement('tr');
    tr.className = index % 2 === 1 ? 'odd' : 'even';
    const isOther = otherOnvifDevice(row[1]) !== null;
    tr.classList.toggle('row-onvif', isOther);
    row.forEach((cell) => {
      const td = document.createElement('td');
      td.textContent = cell;
      tr.append(td);
    });
    tr.append(createRowActionsCell(isOther, !isOther && isRecorder(toldTypes.get(row[1]), row[0])));
    applyRowFlags(tr, row);
    tbody.append(tr);
    renderChannelRow(tr, row);
  });

  (document.getElementById('discovery_export_csv') as HTMLButtonElement).disabled = filtered.length === 0;
  (document.getElementById('discovery_report') as HTMLButtonElement).disabled = isNoCamera;
  (document.getElementById('discovery_check') as HTMLButtonElement).disabled = isNoCamera;
  (document.getElementById('discovery_checklist') as HTMLButtonElement).disabled = isNoCamera;
  (document.getElementById('discovery_status') as HTMLButtonElement).disabled = isNoCamera;
  (document.getElementById('discovery_tour') as HTMLButtonElement).disabled = isNoCamera && !isTourRunning();
  (document.getElementById('discovery_multi') as HTMLButtonElement).disabled = isNoCamera;

  renderDiscoveryInfo(filtered.length);
}

function renderDiscoveryInfo(shown: number): void {
  const total = state.dataSet.length + otherOnvifRows().length;
  document.getElementById('datatable_info')!.textContent = shown === 0
    ? t('list.showingNone')
    : t('list.showing', { count: shown }) +
      (shown !== total ? ' ' + t('list.filtered', { total }) : '');
}

/** The texts built here rather than marked up with data-i18n. In place, so the
 *  selected row stays selected. */
function onDiscoveryLocaleChanged(): void {
  renderSiteFilter();
  updateRowFlags();
  renderDiscoveryInfo(shownRows().length);
  renderMissingDevices();
  if (state.discoveryViewType === 'topology') renderDiscoveryTopology();
}

/** FR-2.11: saves the visible rows, in both views, under the table's own headers. */
function exportDiscoveryCsv(): void {
  const header = Array.from(document.querySelectorAll('#datatable thead th[data-column]'), (th) => th.textContent!);
  downloadCsv(csvFileName('wisenet-discovery', new Date()), toCsv(header, shownRows()));
}

/** FR-2.14: the visible rows as a printable HTML file. */
function saveInstallationReport(): void {
  const now = new Date();
  const listed = visibleRows();
  const newestFirmware = findNewerFirmware(listed.map((row) => findDeviceDetails(row[1], row[2])));
  const rows = listed.map((row, index): ReportRow => {
    const saved = savedFor(row);
    // "New" and the site are no problems.
    const issues = flagTexts(row).filter((flag) => flag.kind !== 'new' && flag.kind !== 'site').map((flag) => flag.label);
    // Not badges in the list: many sites use HTTP on purpose.
    if (unencryptedWebIps.has(row[1]) && !undiscoveredIps.has(row[1])) issues.push(t('report.http'));
    const checklist = checklistText({ mac: String(row[2] ?? ''), ip: row[1] });
    const newest = newestFirmware[index];
    if (newest !== undefined) issues.push(t('report.olderFirmware', { newest }));
    return {
      name: String(row[0] ?? ''), ip: row[1], mac: String(row[2] ?? ''), port: String(row[3] ?? ''), protocol: String(row[5] ?? ''),
      site: saved?.site ?? '',
      note: [saved?.note ?? '', checklist?.note ?? ''].filter((text) => text !== '').join(' / '),
      issues,
      checklist,
      details: findDeviceDetails(row[1], row[2]),
    };
  });
  const html = buildReportHtml(rows, {
    lang: getLocale(),
    title: t('report.title'),
    created: t('report.created', { date: now.toLocaleString(getLocale()) }),
    count: t('report.count', { count: rows.length }),
    attention: t('report.attention', { count: rows.filter((row) => row.issues.length > 0).length }),
    checklists: `${t('checklist.button')} – ${t('checklist.summary', { done: rows.filter((row) => row.checklist?.state === 'done').length, total: rows.length, problems: rows.filter((row) => row.checklist?.state === 'problem').length })}`,
    checksHint: t('report.checksHint'),
    detailsHint: t('report.detailsHint'),
    headers: {
      name: t('device.name'), ip: t('list.ipAddress'), mac: t('list.macAddress'), port: t('connection.port'),
      model: t('device.model'), firmware: t('device.firmware'), serial: t('device.serial'),
      site: t('saved.site'), checks: t('report.checks'), note: t('saved.note'),
      snapshot: t('check.snapshot'), checklist: t('checklist.button'),
    },
  });
  downloadText(fileName('wisenet-report', 'html', now), html, 'text/html');
}

/** FR-4.12.4: per-row Connect / Open web page buttons (after the six data
 *  cells, so FR-2.5's `cells[0..5]` reads are unaffected). Their glyphs come
 *  from CSS (control-panel.css), not text nodes, so the row's textContent --
 *  compared against the legacy page by TC-4 -- stays the six cells only. */
function createRowActionsCell(isOther: boolean, hasChannels: boolean): HTMLTableCellElement {
  const td = document.createElement('td');
  td.className = 'row-actions';
  const connect = document.createElement('button');
  connect.type = 'button';
  connect.className = 'row-action row-connect';
  connect.dataset.action = 'connect';
  translateAttribute(connect, 'title', 'connection.connect');
  translateAttribute(connect, 'aria-label', 'connection.connect');
  const web = document.createElement('button');
  web.type = 'button';
  web.className = 'row-action row-web';
  web.dataset.action = 'web';
  translateAttribute(web, 'title', 'list.openWeb');
  translateAttribute(web, 'aria-label', 'list.openWeb');
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'row-action row-save'; // its title is set by applyRowFlags()
  save.dataset.action = 'save';
  if (hasChannels) { // FR-2.23
    const channels = document.createElement('button');
    channels.type = 'button';
    channels.className = 'row-action row-channels';
    channels.dataset.action = 'channels';
    channels.setAttribute('aria-expanded', 'false');
    translateAttribute(channels, 'title', 'nvr.show');
    translateAttribute(channels, 'aria-label', 'nvr.show');
    td.append(channels);
  }
  // FR-2.19: another vendor's camera has its web page and its live video.
  if (isOther) {
    connect.dataset.action = 'onvif-live';
    translateAttribute(connect, 'title', 'onvifLive.open');
    translateAttribute(connect, 'aria-label', 'onvifLive.open');
  }
  td.append(...(isOther ? [connect, web] : [connect, web, save]));
  return td;
}

function rowData(tr: HTMLTableRowElement): string[] {
  const cells = tr.querySelectorAll('td');
  return [
    cells[0].textContent!, cells[1].textContent!, cells[2].textContent!,
    cells[3].textContent!, cells[4].textContent!, cells[5].textContent!,
  ];
}

/** Selects `tr` (FR-2.5) unless it already is. */
function selectRow(tr: HTMLTableRowElement): void {
  if (tr.classList.contains('selected')) return;
  document.querySelectorAll('#datatable tbody tr.selected').forEach((selectedRow) => {
    selectedRow.classList.remove('selected');
  });
  tr.classList.add('selected');
  applyDiscoveredDeviceSelection(rowData(tr));
}

/** FR-4.12.4: the device's web page -- its advertised Http URL, or one built
 *  from IP/port/protocol when it advertises none. */
function deviceWebUrl(data: string[]): string {
  if (/^https?:\/\//i.test(data[4])) return data[4];
  const protocol = data[5] === 'https' ? 'https' : 'http';
  return `${protocol}://${data[1]}${data[3] !== '' ? ':' + data[3] : ''}/`;
}

function updateDiscoverySortIndicator(): void {
  document.querySelectorAll('#datatable thead th').forEach((th) => {
    th.classList.remove('sort-asc', 'sort-desc');
  });
  const activeHeader = document.querySelector('#datatable thead th[data-column="' + state.discoverySortColumn + '"]');
  if (activeHeader !== null) {
    activeHeader.classList.add(state.discoverySortAscending ? 'sort-asc' : 'sort-desc');
  }
}

// ---------------------------------------------------------------------
// FR-2.3: Star Topology.
// ---------------------------------------------------------------------
function getTopologyGroupKey(row: string[], groupBy: string): string {
  if (groupBy === 'site') return savedFor(row)?.site || t('saved.noSite');
  const column = Object.prototype.hasOwnProperty.call(TOPOLOGY_GROUP_COLUMN, groupBy) ? TOPOLOGY_GROUP_COLUMN[groupBy] : 1;
  const value = String(row[column]);
  if (groupBy === 'ip') {
    const ipParts = value.split('.');
    return ipParts.length >= 3 ? ipParts.slice(0, 3).join('.') : value;
  }
  if (groupBy === 'mac') {
    const macParts = value.split(':');
    return macParts.length >= 3 ? macParts.slice(0, 3).join(':') : value;
  }
  if (groupBy === 'name') {
    const dashIndex = value.indexOf('-');
    return dashIndex > 0 ? value.substring(0, dashIndex) : value;
  }
  return value;
}

function getTopologyHubLabel(key: string, groupBy: string): string {
  if (groupBy === 'ip') {
    const octetCount = key.split('.').length;
    if (octetCount === 1) return key + '.0.0.0/8';
    if (octetCount === 2) return key + '.0.0/16';
    return key + '.0/24';
  }
  if (groupBy === 'mac') return key + ' (OUI)';
  if (groupBy === 'port') return 'Port ' + key;
  return key;
}

// ip-only: a /24 group key ("a.b.c") implies real subnet containment in its
// /16 ("a.b") and /8 ("a") ancestors -- unlike every other groupBy's hub,
// which stays a single, unlinked node, these ARE linked hub-to-hub because
// /24 ⊂ /16 ⊂ /8 is a real relationship read off the IP itself, not an
// arbitrary grouping choice. See docs/star-topology/DESIGN.md.
function getIpHubChain(key: string): string[] {
  const octets = key.split('.');
  const chain: string[] = [];
  for (let i = 1; i <= octets.length; i++) {
    chain.push(octets.slice(0, i).join('.'));
  }
  return chain; // "192.168.214" -> ["192", "192.168", "192.168.214"]
}

export function renderDiscoveryTopology(): void {
  const container = document.getElementById('datatable_topology');
  if (container === null) return;

  const groupIndex: { [key: string]: number } = {};
  let groupCount = 0;
  const hubSeen: { [nodeId: string]: boolean } = {};
  const nodes: any[] = [];
  const edges: any[] = [];

  [...state.dataSet, ...otherOnvifRows()].forEach((row) => {
    if (!isRowVisible(row)) return;

    const name = row[0];
    const ip = row[1];
    const groupKey = getTopologyGroupKey(row, state.discoveryTopologyGroupBy);
    const isIp = state.discoveryTopologyGroupBy === 'ip';
    // For ip, color cycles by /8 root (colorKey), not by /24 leaf hub, so an
    // entire subnet-containment chain (getIpHubChain) reads as one visual
    // branch -- pre-hierarchy this used to be a new color per /24.
    const colorKey = isIp ? groupKey.split('.')[0] : groupKey;

    if (!(colorKey in groupIndex)) {
      groupIndex[colorKey] = groupCount++;
    }
    const colors = TOPOLOGY_GROUP_COLORS[groupIndex[colorKey] % TOPOLOGY_GROUP_COLORS.length];

    const hubChain = isIp ? getIpHubChain(groupKey) : [groupKey];
    hubChain.forEach((hubKey, i) => {
      const hubId = 'hub:' + hubKey;
      if (hubSeen[hubId]) return;
      hubSeen[hubId] = true;
      nodes.push({
        id: hubId,
        label: getTopologyHubLabel(hubKey, state.discoveryTopologyGroupBy),
        shape: 'dot',
        size: 16,
        color: colors.hub,
        font: { color: '#ffffff' },
      });
      if (i > 0) {
        edges.push({ from: 'hub:' + hubChain[i - 1], to: hubId, color: { color: '#888888' } });
      }
    });

    const flags = flagTexts(row);
    const isOther = otherOnvifDevice(ip) !== null;
    const hasConflict = flags.some((flag) => flag.kind === 'conflict');
    nodes.push({
      id: ip,
      label: name || ip,
      title: [ip, ...flags.map((flag) => flag.label)].join(' · '),
      shape: isOther ? 'diamond' : 'dot',
      size: 10,
      color: hasConflict ? { background: colors.leaf, border: '#ff3b30' } : colors.leaf,
      ...(hasConflict ? { borderWidth: 4 } : {}),
      font: { color: '#ffffff' },
    });
    edges.push({ from: 'hub:' + groupKey, to: ip, color: { color: '#888888' } });
    readChannels(ip).forEach(({ number, name: channelName }) => { // FR-2.23: of a recorder that is open in the table
      const id = `channel:${ip}#${number}`;
      nodes.push({ id, label: channelName || String(number), title: t('nvr.play', { channel: number }), shape: 'square', size: 7, color: colors.leaf, font: { color: '#ffffff', size: 11 } });
      edges.push({ from: ip, to: id, color: { color: '#888888' } });
    });
  });

  const data = { nodes: new DataSet(nodes), edges: new DataSet(edges) };
  const options = {
    physics: { barnesHut: { springLength: 90 }, stabilization: { iterations: 150, fit: false } },
    interaction: { hover: true },
    layout: { improvedLayout: false },
  };

  if (state.visNetwork !== null) {
    state.visNetwork.destroy();
    state.visNetwork = null;
  }

  state.visNetwork = new Network(container, data, options);
  state.visNetwork.on('click', (params: any) => {
    if (params.nodes.length === 0) return;
    let nodeId = state.visNetwork.getNodeAt(params.pointer.DOM);
    if (nodeId === undefined || nodeId === null) return;
    nodeId = String(nodeId);
    if (nodeId.indexOf('hub:') === 0) return;
    const channel = /^channel:(.+)#(\d+)$/.exec(nodeId);
    if (channel !== null) {
      const recorder = state.dataSet.find((r) => r[1] === channel[1]);
      if (recorder) playRecorderChannel(recorder, Number(channel[2]));
      return;
    }
    const row = state.dataSet.find((r) => r[1] === nodeId);
    if (row) applyDiscoveredDeviceSelection(row);
  });
  state.visNetwork.on('stabilizationIterationsDone', () => {
    state.visNetwork.stopSimulation();
    state.visNetwork.setOptions({ physics: { enabled: false } });
    state.visNetwork.fit({ animation: { duration: 300, easingFunction: 'easeInOutQuad' } });
  });
}

export function setDiscoveryViewType(viewType: string): void {
  state.discoveryViewType = viewType as 'table' | 'topology';
  const tableScroll = document.querySelector('.datatable-scroll') as HTMLElement;
  const topologyContainer = document.getElementById('datatable_topology') as HTMLElement;
  const infoElement = document.getElementById('datatable_info') as HTMLElement;
  const groupByWrap = document.getElementById('discovery_topology_group_by_wrap') as HTMLElement;
  if (viewType === 'topology') {
    tableScroll.style.display = 'none';
    infoElement.style.display = 'none';
    topologyContainer.style.display = 'block';
    groupByWrap.style.display = '';
    renderDiscoveryTopology();
  } else {
    tableScroll.style.display = '';
    infoElement.style.display = '';
    topologyContainer.style.display = 'none';
    groupByWrap.style.display = 'none';
  }
}

// ---------------------------------------------------------------------
// Setup -- registers everything above, plus #web toggle, table sort
// headers, search box, and the discover/known-devices event sources
// (FR-2.4). The #drag divider (FR-2.6) is set up separately by
// dynamicLayout.ts's setupSplitLayout(), not here -- it moved from a
// simple horizontal-only resize into an orientation-aware row/column
// split, a broader layout concern than this module's own scope.
// ---------------------------------------------------------------------
export function setupDiscovery(): void {
  setDeviceSelectionHandler(applyDiscoveredDeviceSelection);
  onLocaleChanged(onDiscoveryLocaleChanged);
  document.querySelectorAll('#datatable thead th[data-column]').forEach((th) => {
    th.addEventListener('click', () => {
      const column = Number((th as HTMLElement).dataset.column);
      if (state.discoverySortColumn === column) {
        state.discoverySortAscending = !state.discoverySortAscending;
      } else {
        state.discoverySortColumn = column;
        state.discoverySortAscending = true;
      }
      updateDiscoverySortIndicator();
      renderDiscoveryTable();
    });
  });
  updateDiscoverySortIndicator();
  setOnvifChangeHandler(() => {
    renderDiscoveryTable();
    if (state.discoveryViewType === 'topology') renderDiscoveryTopology();
  });
  setupSavedDevices(onSavedDevicesChanged);
  onSavedDevicesChanged(); // the first render, saved devices included

  document.getElementById('discovery_site')!.addEventListener('change', function (this: HTMLSelectElement) {
    siteFilter = this.value;
    renderDiscoveryTable();
    if (state.discoveryViewType === 'topology') renderDiscoveryTopology();
  });

  document.getElementById('datatable_search')!.addEventListener('input', function (this: HTMLInputElement) {
    state.discoverySearchText = this.value.trim().toLowerCase();
    renderDiscoveryTable();
    if (state.discoveryViewType === 'topology') renderDiscoveryTopology();
  });

  document.getElementById('discovery_export_csv')!.addEventListener('click', exportDiscoveryCsv);
  document.getElementById('discovery_report')!.addEventListener('click', saveInstallationReport);
  const checkTargetOf = (row: string[]): CheckTarget => ({
    name: String(row[0] ?? ''), ip: row[1], mac: String(row[2] ?? ''), port: String(row[3] ?? ''), protocol: String(row[5] ?? ''),
  });
  setupDeviceCheck(() => visibleRows().map(checkTargetOf));
  setupSiteStatus(() => visibleRows().map(checkTargetOf));
  setupOutages();
  setupChecklist(() => visibleRows().map(checkTargetOf));
  setupFloorPlan(() => state.dataSet.map(checkTargetOf), ({ mac, ip }) => {
    const row = visibleRows().find((one) => isSameDevice({ mac: String(one[2] ?? ''), ip: one[1] }, { mac, ip }));
    if (row !== undefined) playRecorderChannel(row, 1);
    return row !== undefined;
  });
  setupAccountCheck(() => state.dataSet.filter((row) => !undiscoveredIps.has(row[1])).map(checkTargetOf));

  setupCameraTour(visibleRows, (row) => void connectRow(row, applyDiscoveredDeviceSelection));
  setupSavedAccountLogin(() => {
    const tr = document.querySelector<HTMLTableRowElement>('#datatable tbody tr.selected');
    return tr === null ? null : rowData(tr);
  }, () => {});
  setupMultiView(visibleRows, connectionTargetOf);
  setupNvrChannels({
    targetOf: connectionTargetOf, play: playRecorderChannel, rowOf: rowData,
    onRead: () => { if (state.discoveryViewType === 'topology') renderDiscoveryTopology(); },
  });
  document.getElementById('device_type')!.addEventListener('change', () => { isTypeFromRow = false; });
  setupIpRange((ip) => state.dataSet.some((row) => row[1] === ip));

  document.getElementById('discovery_view_type')!.addEventListener('change', function (this: HTMLSelectElement) {
    setDiscoveryViewType(this.value);
  });

  document.getElementById('discovery_topology_group_by')!.addEventListener('change', function (this: HTMLSelectElement) {
    state.discoveryTopologyGroupBy = this.value;
    renderDiscoveryTopology();
  });

  document.getElementById('web')!.addEventListener('click', () => {
    const webdiv = document.getElementById('webdiv') as HTMLElement;
    if (webdiv.style.display === 'none' || webdiv.style.visibility === 'hidden') {
      webdiv.style.display = 'block';
    } else {
      webdiv.style.display = 'none';
    }
  });

  document.querySelector('#datatable tbody')!.addEventListener('click', (event) => {
    const tr = (event.target as HTMLElement).closest('tr');
    if (tr === null || tr.classList.contains('channel-row')) return;

    // FR-4.12.4: row action buttons act on their row without toggling it.
    const action = (event.target as HTMLElement).closest<HTMLElement>('.row-action');
    if (action !== null) {
      if (action.dataset.action === 'web') {
        window.open(deviceWebUrl(rowData(tr)), '_blank', 'noopener');
      } else if (action.dataset.action === 'onvif-live') {
        const device = otherOnvifDevice(rowData(tr)[1]);
        if (device !== null) openOnvifLive(device);
      } else if (action.dataset.action === 'save') {
        saveRow(rowData(tr));
      } else if (action.dataset.action === 'channels') {
        void toggleChannels(tr, rowData(tr));
      } else {
        void connectRow(rowData(tr), () => selectRow(tr));
      }
      return;
    }

    if (tr.classList.contains('row-onvif')) return; // FR-2.19: the page's player can't connect to it

    if (tr.classList.contains('selected')) {
      tr.classList.remove('selected');
      (document.getElementById('web') as HTMLButtonElement).disabled = true;
    } else {
      document.querySelectorAll('#datatable tbody tr.selected').forEach((selectedRow) => {
        selectedRow.classList.remove('selected');
      });
      tr.classList.add('selected');
      applyDiscoveredDeviceSelection(rowData(tr));
    }
  });

  // FR-4.12.4: double-click a row to connect. Its two clicks have toggled the
  // selection on and off again, so select it once more first.
  document.querySelector('#datatable tbody')!.addEventListener('dblclick', (event) => {
    const tr = (event.target as HTMLElement).closest('tr');
    if (tr === null || tr.classList.contains('row-onvif') || tr.classList.contains('channel-row') || (event.target as HTMLElement).closest('.row-action') !== null) return;
    void connectRow(rowData(tr as HTMLTableRowElement), () => selectRow(tr as HTMLTableRowElement));
  });

  window.addEventListener(
    'discover',
    (event: any) => {
      try {
        if (event.type === 'discover' && event.detail !== null) {
          addDiscoveredDeviceRow(event.detail.data);
        }
      } catch (error) {
        console.log('Error on postMessage back to APP' + error);
      }
    },
    false,
  );

  if (IS_EXTENSION) {
    chrome.runtime.onMessage.addListener((message: any) => {
      if (message && message.type === 'wisenet-discover-result' && message.detail) {
        // FR-2.7: the service worker's socket.ts can't write #result itself.
        appendDiscoveryLogLine(message.detail);
        addDiscoveredDeviceRow(message.detail);
      }
    });
    chrome.runtime.sendMessage({ type: 'wisenet-request-known-devices' }, (response: any) => {
      if (chrome.runtime.lastError) {
        return;
      }
      if (response && Array.isArray(response.devices)) {
        response.devices.forEach((device: any) => {
          appendDiscoveryLogLine(device);
          addDiscoveredDeviceRow(device);
        });
      }
    });
  }

  // Explicit startup call, unconditional -- matches the original's own
  // second DOMContentLoaded listener, which calls this once after
  // #player_list already has its options (see session.ts / SRS FR-15.1's
  // corrected note: getSelectedPlayer() is not actually null after load).
  onPlayerSelect();
}
