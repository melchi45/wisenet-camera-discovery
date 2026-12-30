// Saved devices: storage, the save/edit dialog, and list import/export --
// SRS FR-2.13. The rules are in savedDevices.ts.

import { t } from '../../component/i18n/i18n';
import { setupDialog, type DialogController } from './dialog';
import { downloadText, fileName } from './discoveryExport';
import {
  findSaved, isIpv4, parseSaved, removeSaved, serializeSaved, sitesOf, upsertSaved, type SavedDevice,
} from './savedDevices';

const STORAGE_KEY = 'wisenet-saved-devices';

let saved: SavedDevice[] = [];
let onChanged: () => void = () => {};
let dialog: DialogController;
/** The entry (or discovered device) being edited; null while adding by hand. */
let editing: SavedDevice | null = null;

const input = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;

export function getSavedDevices(): SavedDevice[] {
  return saved;
}

function showMessage(text: string): void {
  document.getElementById('saved_device_message')!.textContent = text;
}

/** False when it could not be stored; the list then stays as it was. */
function store(list: SavedDevice[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, serializeSaved(list));
  } catch {
    showMessage(t('saved.storageFailed'));
    return false;
  }
  saved = list;
  onChanged();
  return true;
}

/** From another dialog; false when they could not be stored. */
export function addSavedDevices(devices: SavedDevice[]): boolean {
  return store(devices.reduce(upsertSaved, saved));
}

/** `device` null: an empty form for a device discovery can't reach. */
export function openSavedDeviceDialog(device: SavedDevice | null): void {
  const existing = device === null ? undefined : findSaved(saved, device);
  // The device's current address wins over the saved one.
  editing = device === null ? null : { ...device, site: existing?.site ?? '', note: existing?.note ?? '' };
  input('saved_device_name').value = editing?.name ?? '';
  input('saved_device_ip').value = editing?.ip ?? '';
  input('saved_device_port').value = editing?.port ?? '80';
  input('saved_device_protocol').value = editing?.protocol ?? 'http';
  input('saved_device_site').value = editing?.site ?? '';
  input('saved_device_note').value = editing?.note ?? '';
  (document.getElementById('saved_device_remove') as HTMLButtonElement).hidden = existing === undefined;
  document.getElementById('saved_device_sites')!.replaceChildren(...sitesOf(saved).map((site) => {
    const option = document.createElement('option');
    option.value = site;
    return option;
  }));
  (document.getElementById('saved_device_export') as HTMLButtonElement).disabled = saved.length === 0;
  showMessage('');
  dialog.open(input(device === null ? 'saved_device_ip' : 'saved_device_site'));
}

function save(): void {
  const ip = input('saved_device_ip').value.trim();
  if (!isIpv4(ip)) {
    showMessage(t('saved.invalidIp'));
    input('saved_device_ip').focus();
    return;
  }
  const entry: SavedDevice = {
    name: input('saved_device_name').value,
    ip,
    mac: editing?.mac ?? '',
    port: input('saved_device_port').value,
    url: editing?.url ?? '',
    protocol: input('saved_device_protocol').value === 'https' ? 'https' : 'http',
    site: input('saved_device_site').value,
    note: input('saved_device_note').value,
  };
  // An edited IP must not leave the old entry behind.
  const list = editing === null ? saved : removeSaved(saved, editing);
  if (store(upsertSaved(list, entry))) dialog.close();
}

async function importFile(file: File): Promise<void> {
  const list = parseSaved(await file.text());
  if (list === null) {
    showMessage(t('saved.importFailed'));
    return;
  }
  if (store(list.reduce(upsertSaved, saved))) showMessage(t('saved.imported', { count: list.length }));
  (document.getElementById('saved_device_export') as HTMLButtonElement).disabled = saved.length === 0;
}

export function setupSavedDevices(changed: () => void): void {
  try { saved = parseSaved(localStorage.getItem(STORAGE_KEY)) ?? []; } catch { /* storage blocked */ }
  onChanged = changed;
  dialog = setupDialog('saved_device_modal');
  document.getElementById('discovery_add_device')!.addEventListener('click', () => openSavedDeviceDialog(null));
  document.getElementById('saved_device_form')!.addEventListener('submit', (event) => {
    event.preventDefault();
    save();
  });
  document.getElementById('saved_device_remove')!.addEventListener('click', () => {
    if (editing !== null && store(removeSaved(saved, editing))) dialog.close();
  });
  document.getElementById('saved_device_export')!.addEventListener('click', () => {
    downloadText(fileName('wisenet-saved-devices', 'json', new Date()), serializeSaved(saved), 'application/json');
  });
  const file = input('saved_device_file');
  document.getElementById('saved_device_import')!.addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = ''; // the same file can be chosen again
    if (chosen !== undefined) void importFile(chosen);
  });
}
