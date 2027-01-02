// FR-2.19 (extension only): cameras of other vendors, shown in the discovery list
// with an "ONVIF" badge. They are never in `state.dataSet`: what takes its
// cameras from there (Connect, Check devices, the tour, the multi-camera view)
// signs in with the account for Wisenet cameras.

import { onLocaleChanged, t, translateElement } from '../../component/i18n/i18n';
import type { OnvifDevice } from '../../nodejs/onvifDiscovery';
import { makeCheckboxRow } from './startupWindowSettings';
import { state } from './state';

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'onvifDiscovery';
const devices = new Map<string, OnvifDevice>();
let enabled = false;
let isHostTooOld = false;

const available = (): boolean => typeof IS_EXTENSION !== 'undefined' && IS_EXTENSION && typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);

let onChanged: () => void = () => {};

/** null for an address of the discovery list: what is in it is not "other". */
export function otherOnvifDevice(ip: string): OnvifDevice | null {
  const device = devices.get(ip);
  return device === undefined || state.dataSet.some((row) => row[1] === ip) ? null : device;
}

/** With the columns of the discovery list. ONVIF tells no MAC address. */
export function otherOnvifRows(): string[][] {
  const listed = new Set(state.dataSet.map((row) => row[1]));
  return [...devices.values()].filter(({ ip }) => !listed.has(ip)).map((device) => {
    const { protocol, port } = new URL(device.url);
    const isHttps = protocol === 'https:';
    return [device.name || device.model, device.ip, '', port || (isHttps ? '443' : '80'), device.url, isHttps ? 'https' : 'http'];
  });
}

/** The line below the list. Also called when the discovery list changed. */
export function renderOnvifStatus(): void {
  const status = document.getElementById('onvif_devices_status');
  if (status === null) return;
  status.hidden = !enabled;
  const text = isHostTooOld ? t('network.oldHost') : `${t('onvif.heading')} · ${t('onvif.found', { count: otherOnvifRows().length })}`;
  if (status.textContent !== text) status.textContent = text; // a live region
}

/** An older host doesn't tell it; then the usual place. */
function serviceOf({ url, service }: any): string {
  try {
    if (new URL(service).origin === new URL(url).origin) return new URL(service).href;
  } catch { /* none */ }
  return `${url}onvif/device_service`;
}

/** Returns whether it is new or different: each device answers once a minute. */
function addDevice(device: any): boolean {
  // The native host builds the address like this; a link to anything else is not made.
  if (typeof device?.ip !== 'string' || !/^https?:\/\/[\d.]+(:\d+)?\/$/.test(device.url)) return false;
  try { new URL(device.url); } catch { return false; } // a port above 65535
  const told: OnvifDevice = { name: String(device.name ?? ''), model: String(device.model ?? ''), ip: device.ip, url: device.url, service: serviceOf(device) };
  const isKnown = JSON.stringify(devices.get(told.ip)) === JSON.stringify(told);
  devices.set(told.ip, told);
  return !isKnown;
}

function onResult(result: any): void {
  isHostTooOld = result?.oldHost === true;
  // Drawing the list again drops the selected row, so only for a change.
  if (!isHostTooOld && addDevice(result?.device)) onChanged();
  renderOnvifStatus();
}

function setEnabled(on: boolean): void {
  enabled = on;
  const hadDevices = devices.size > 0;
  devices.clear();
  isHostTooOld = false;
  if (hadDevices) onChanged();
  renderOnvifStatus();
}

/** `handler`: the devices of the list changed. */
export function setOnvifChangeHandler(handler: () => void): void {
  onChanged = handler;
}

/** No-op outside the extension. */
export function setupOnvifDevices(): void {
  if (!available()) return;
  onLocaleChanged(renderOnvifStatus);
  // From this page's own discovery, or from the background's.
  window.addEventListener('onvif-discover', (event) => onResult((event as CustomEvent).detail));
  chrome.runtime.onMessage.addListener((message: any) => {
    if (message?.type === 'wisenet-onvif-result') onResult(message.detail);
  });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && SETTING_KEY in changes) setEnabled(changes[SETTING_KEY].newValue === true);
  });
  chrome.storage.local.get({ [SETTING_KEY]: false }, (data: any) => {
    if (data?.[SETTING_KEY] !== true) return;
    setEnabled(true);
    chrome.runtime.sendMessage({ type: 'wisenet-request-known-devices' }, (response: any) => {
      if (chrome.runtime.lastError || !enabled) return;
      isHostTooOld ||= response?.onvif?.oldHost === true;
      const changes = (response?.onvif?.devices ?? []).filter(addDevice);
      if (changes.length > 0) onChanged();
      renderOnvifStatus();
    });
  });
}

/** A section of the ⚙️ Settings dashboard. socket.ts reads the setting. */
export function mountOnvifDiscoverySettings(containerId: string): void {
  const container = document.getElementById(containerId);
  if (!available() || container === null || container.querySelector('#settings_onvif') !== null) return;
  const section = document.createElement('div');
  section.id = 'settings_onvif';
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'onvif.heading');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'settings_onvif_enabled';
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'onvif.hintLive');
  section.append(heading, makeCheckboxRow('onvif.enabled', input), hint);
  container.append(section);

  input.addEventListener('change', () => { chrome.storage.local.set({ [SETTING_KEY]: input.checked }); });
  chrome.storage.local.get({ [SETTING_KEY]: false }, (data: any) => { input.checked = data[SETTING_KEY] === true; });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && SETTING_KEY in changes) input.checked = changes[SETTING_KEY].newValue === true;
  });
}
