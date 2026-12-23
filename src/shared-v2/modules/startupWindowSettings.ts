// FR-12.12 (src/shared-v2/-only, extension only): "Open this window when the
// browser starts", as a section appended to the ⚙️ Settings dashboard's
// #settings_form, with an option to start it minimized.
//
// background.ts reads the `openWindowOnStartup` key from chrome.storage.local
// in chrome.runtime.onStartup and opens the same window the toolbar icon
// opens. Like the local discovery server's setting (FR-12.11), it lives in
// chrome.storage.local rather than the dashboard's localStorage because the
// service worker has no localStorage.
//
// Not mounted at all outside the extension (IS_EXTENSION false): a web page
// cannot open itself when the browser starts.

declare var chrome: any;
declare var IS_EXTENSION: boolean;

const SETTING_KEY = 'openWindowOnStartup';

export interface StartupWindowSettings {
  enabled: boolean;
  minimized: boolean;
}

/** Pure: anything stored (or nothing) -> a complete setting, default off.
 *  Same rule as background.ts's normalizeOpenWindowOnStartup(). */
export function normalizeStartupWindowSettings(raw: unknown): StartupWindowSettings {
  const value: any = raw !== null && typeof raw === 'object' ? raw : {};
  return { enabled: value.enabled === true, minimized: value.minimized === true };
}

function makeCheckboxRow(labelText: string, input: HTMLInputElement): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const label = document.createElement('label');
  label.htmlFor = input.id;
  label.textContent = labelText;
  row.append(label, input);
  return row;
}

/** Idempotent; a no-op outside the extension or without chrome.storage. */
export function mountStartupWindowSettings(containerId: string): void {
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
    return;
  }
  const container = document.getElementById(containerId);
  if (container === null || container.querySelector('#settings_startup_window') !== null) {
    return;
  }

  const section = document.createElement('div');
  section.id = 'settings_startup_window';
  section.className = 'sd-settings-section';

  const heading = document.createElement('h3');
  heading.textContent = 'Browser startup';

  const enabledInput = document.createElement('input');
  enabledInput.type = 'checkbox';
  enabledInput.id = 'settings_startup_window_enabled';

  const minimizedInput = document.createElement('input');
  minimizedInput.type = 'checkbox';
  minimizedInput.id = 'settings_startup_window_minimized';

  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  hint.textContent = 'Opens this window, as the toolbar icon does, each time the browser starts with this profile. '
    + 'Automatic discovery runs at startup either way; this only adds the window.';

  section.append(
    heading,
    makeCheckboxRow('Open this window when the browser starts', enabledInput),
    makeCheckboxRow('Start minimized', minimizedInput),
    hint,
  );
  container.append(section);

  let current = normalizeStartupWindowSettings(null);

  function render(): void {
    enabledInput.checked = current.enabled;
    minimizedInput.checked = current.minimized;
    minimizedInput.disabled = !current.enabled;
  }

  function saveFromInputs(): void {
    current = { enabled: enabledInput.checked, minimized: minimizedInput.checked };
    chrome.storage.local.set({ [SETTING_KEY]: current });
    render();
  }

  enabledInput.addEventListener('change', saveFromInputs);
  minimizedInput.addEventListener('change', saveFromInputs);

  chrome.storage.local.get({ [SETTING_KEY]: null }, (data: any) => {
    current = normalizeStartupWindowSettings(data[SETTING_KEY]);
    render();
  });
  chrome.storage.onChanged.addListener((changes: any, areaName: string) => {
    if (areaName === 'local' && SETTING_KEY in changes) {
      current = normalizeStartupWindowSettings(changes[SETTING_KEY].newValue);
      render();
    }
  });
  render();
}
