// FR-2.19 (extension only): "Other ONVIF devices", below the discovery list. A list
// of its own on purpose: the discovery list's actions (Connect, Check devices, the
// camera tour, the multi-camera view) sign in with the account for Wisenet
// cameras, which must not go to a camera of another vendor.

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

const toNumbers = (ip: string): number[] => ip.split('.').map(Number);
function byAddress(a: OnvifDevice, b: OnvifDevice): number {
  const [left, right] = [toNumbers(a.ip), toNumbers(b.ip)];
  const at = left.findIndex((part, i) => part !== right[i]);
  return at === -1 ? 0 : left[at] - right[at];
}

/** Also called when the discovery list changed: what is in it is not "other". */
export function renderOnvifDevices(): void {
  const section = document.getElementById('onvif_devices');
  if (section === null) return;
  const listed = new Set(state.dataSet.map((row) => row[1]));
  const others = [...devices.values()].filter((device) => !listed.has(device.ip)).sort(byAddress);
  section.hidden = !enabled;
  document.getElementById('onvif_devices_table')!.hidden = others.length === 0;
  const status = document.getElementById('onvif_devices_status')!;
  const text = isHostTooOld ? t('network.oldHost') : t('onvif.found', { count: others.length });
  if (status.textContent !== text) status.textContent = text; // a live region
  document.querySelector('#onvif_devices_table tbody')!.replaceChildren(...others.map((device) => {
    const row = document.createElement('tr');
    const link = document.createElement('a');
    link.textContent = device.ip;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.href = device.url;
    [device.name, link, device.model].forEach((content) => { row.insertCell().append(content); });
    return row;
  }));
}

function addDevice(device: any): void {
  // The native host builds the address like this; a link to anything else is not made.
  if (typeof device?.ip !== 'string' || !/^https?:\/\/[\d.]+(:\d+)?\/$/.test(device.url)) return;
  devices.set(device.ip, { name: String(device.name ?? ''), model: String(device.model ?? ''), ip: device.ip, url: device.url });
}

function onResult(result: any): void {
  if (result?.oldHost === true) isHostTooOld = true;
  else {
    isHostTooOld = false;
    addDevice(result?.device);
  }
  renderOnvifDevices();
}

function setEnabled(on: boolean): void {
  enabled = on;
  devices.clear();
  isHostTooOld = false;
  renderOnvifDevices();
}

/** No-op outside the extension. */
export function setupOnvifDevices(): void {
  if (!available()) return;
  onLocaleChanged(renderOnvifDevices);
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
      (response?.onvif?.devices ?? []).forEach(addDevice);
      renderOnvifDevices();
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
  translateElement(hint, 'onvif.hint');
  section.append(heading, makeCheckboxRow('onvif.enabled', input), hint);
  container.append(section);

  input.addEventListener('change', () => { chrome.storage.local.set({ [SETTING_KEY]: input.checked }); });
  chrome.storage.local.get({ [SETTING_KEY]: false }, (data: any) => { input.checked = data[SETTING_KEY] === true; });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && SETTING_KEY in changes) input.checked = changes[SETTING_KEY].newValue === true;
  });
}
