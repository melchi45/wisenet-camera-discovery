// A small, general settings surface (currently holding just
// src/component/log-archive/'s rotation settings, but structured so a
// later, unrelated setting could reuse the same store/modal rather than
// inventing its own) -- see docs/settings-dashboard-component/ for the
// full spec.
//
// Backed by localStorage, not chrome.storage.local -- works identically in
// both dist targets (the Chrome extension and the plain nodejs page) with
// no IS_EXTENSION branching, and localStorage is available in a
// chrome-extension:// page's own origin same as any other page's. Settings
// changes take effect immediately (read fresh at the point of use, e.g.
// logArchive.ts's rotate()) -- no reload needed, and no separate "Save"
// button, matching this codebase's existing toggle/checkbox convention.

import {
  LANGUAGES,
  normalizeLanguageSetting,
  translateAttribute,
  translateElement,
  type LanguageSetting,
} from '../i18n/i18n';

export interface LogArchiveSettings {
  /** Once a target's current archive file would exceed this many
   *  megabytes, it rotates to a new file instead of continuing to grow. */
  rotateThresholdMB: number;
  /** Rotated-out files beyond this count (oldest first) are deleted as
   *  part of rotating. The current, not-yet-rotated file never counts
   *  against this. */
  maxRotatedFiles: number;
}

/** How much text each log panel's `<textarea>` itself holds -- i.e. how far
 *  back the user can scroll within the panel, and the panel's own memory
 *  footprint. Deliberately a SECOND, separate store rather than more fields
 *  on `LogArchiveSettings`: these govern the live panels, not the on-disk
 *  archive, and MRD.md's "Why one general store" section already calls for
 *  a plain function group per setting group rather than one growing
 *  catch-all. Anything trimmed past these limits is still preserved to disk
 *  whenever a folder is connected (see ../log-archive-component/). */
export interface LogPanelSettings {
  /** Normal ceiling, in characters, applied while a panel is following its
   *  own bottom (not paused). */
  liveMaxChars: number;
  /** Ceiling applied instead while a panel is paused (scrolled away from
   *  its bottom, an active search, or a manual text selection) -- trimming
   *  shifts every character after the cut, which would drift whatever the
   *  user is currently looking at, so a paused panel is allowed to grow
   *  further before it trims. */
  pausedMaxChars: number;
}

/** ONVIF event popups (src/shared-v2/modules/onvifEventToast.ts, window-ui
 *  SRS FR-12.9). A third store, same "one function group per setting
 *  group" rule as LogPanelSettings above. */
export interface OnvifToastSettings {
  /** Pop up ONVIF event notifications over the video. Independent of the
   *  ONVIF Information panel's own "Use" checkbox. */
  enabled: boolean;
  /** How long each popup stays, in seconds (hovering pauses it). */
  durationSec: number;
  /** Comma-separated, case-insensitive substrings matched against the
   *  event's label/topic; empty shows every event. */
  topicFilter: string;
}

const STORAGE_KEY = 'wisenet-log-archive-settings';
const DEFAULT_SETTINGS: LogArchiveSettings = { rotateThresholdMB: 10, maxRotatedFiles: 20 };

const PANEL_STORAGE_KEY = 'wisenet-log-panel-settings';
const DEFAULT_PANEL_SETTINGS: LogPanelSettings = { liveMaxChars: 100_000, pausedMaxChars: 2_000_000 };

const ONVIF_TOAST_STORAGE_KEY = 'wisenet-onvif-toast-settings';
const DEFAULT_ONVIF_TOAST_SETTINGS: OnvifToastSettings = { enabled: true, durationSec: 4, topicFilter: '' };
const MIN_ONVIF_TOAST_DURATION_SEC = 1;
const MAX_ONVIF_TOAST_DURATION_SEC = 30;

type OnvifToastSettingsChangeListener = (settings: OnvifToastSettings) => void;
const onvifToastListeners: OnvifToastSettingsChangeListener[] = [];

/** UI language (ROADMAP F9, docs/i18n-component/). A fourth store, same
 *  "one function group per setting group" rule. The store only persists the
 *  choice; the page applies it (src/component/i18n/'s setLanguage()). */
const LANGUAGE_STORAGE_KEY = 'wisenet-ui-language';
type LanguageSettingChangeListener = (setting: LanguageSetting) => void;
const languageListeners: LanguageSettingChangeListener[] = [];

export function getUiLanguageSetting(): LanguageSetting {
  try {
    return normalizeLanguageSetting(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function setUiLanguageSetting(setting: LanguageSetting): void {
  const value = normalizeLanguageSetting(setting);
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, value);
  } catch {
    // Best-effort, same as setLogArchiveSettings().
  }
  languageListeners.forEach((listener) => listener(value));
}

/** Returns an unsubscribe function. */
export function onUiLanguageSettingChanged(listener: LanguageSettingChangeListener): () => void {
  languageListeners.push(listener);
  return () => {
    const index = languageListeners.indexOf(listener);
    if (index !== -1) {
      languageListeners.splice(index, 1);
    }
  };
}

type SettingsChangeListener = (settings: LogArchiveSettings) => void;
const listeners: SettingsChangeListener[] = [];

type PanelSettingsChangeListener = (settings: LogPanelSettings) => void;
const panelListeners: PanelSettingsChangeListener[] = [];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function getLogArchiveSettings(): LogArchiveSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<LogArchiveSettings>;
    return {
      rotateThresholdMB: isFiniteNumber(parsed.rotateThresholdMB) && parsed.rotateThresholdMB > 0
        ? parsed.rotateThresholdMB
        : DEFAULT_SETTINGS.rotateThresholdMB,
      maxRotatedFiles: isFiniteNumber(parsed.maxRotatedFiles) && parsed.maxRotatedFiles >= 0
        ? parsed.maxRotatedFiles
        : DEFAULT_SETTINGS.maxRotatedFiles,
    };
  } catch {
    // localStorage unavailable (private mode/blocked) or corrupt JSON --
    // fall back to defaults rather than breaking the caller.
    return { ...DEFAULT_SETTINGS };
  }
}

export function setLogArchiveSettings(settings: LogArchiveSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Best-effort -- if storage is blocked, the in-memory listeners below
    // still get notified for this session, just not persisted.
  }
  listeners.forEach((listener) => listener(settings));
}

/** Returns an unsubscribe function. */
export function onLogArchiveSettingsChanged(listener: SettingsChangeListener): () => void {
  listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index !== -1) {
      listeners.splice(index, 1);
    }
  };
}

/** Read fresh at the point of use (`helpers.ts`'s `appendLogPanelLine()`),
 *  same convention as `getLogArchiveSettings()` -- a change takes effect on
 *  the very next appended line, no reload needed. */
export function getLogPanelSettings(): LogPanelSettings {
  try {
    const raw = localStorage.getItem(PANEL_STORAGE_KEY);
    if (raw === null) {
      return { ...DEFAULT_PANEL_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<LogPanelSettings>;
    const liveMaxChars = isFiniteNumber(parsed.liveMaxChars) && parsed.liveMaxChars > 0
      ? parsed.liveMaxChars
      : DEFAULT_PANEL_SETTINGS.liveMaxChars;
    return {
      liveMaxChars,
      // Never below the live ceiling -- a paused panel that trimmed HARDER
      // than a following one would drift exactly the content the pause
      // exists to hold still.
      pausedMaxChars: isFiniteNumber(parsed.pausedMaxChars) && parsed.pausedMaxChars >= liveMaxChars
        ? parsed.pausedMaxChars
        : Math.max(liveMaxChars, DEFAULT_PANEL_SETTINGS.pausedMaxChars),
    };
  } catch {
    return { ...DEFAULT_PANEL_SETTINGS };
  }
}

export function setLogPanelSettings(settings: LogPanelSettings): void {
  try {
    localStorage.setItem(PANEL_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Best-effort, same as setLogArchiveSettings().
  }
  panelListeners.forEach((listener) => listener(settings));
}

/** Returns an unsubscribe function. */
export function onLogPanelSettingsChanged(listener: PanelSettingsChangeListener): () => void {
  panelListeners.push(listener);
  return () => {
    const index = panelListeners.indexOf(listener);
    if (index !== -1) {
      panelListeners.splice(index, 1);
    }
  };
}

/** Read fresh at the point of use (every popup), same convention as the
 *  two getters above. */
export function getOnvifToastSettings(): OnvifToastSettings {
  try {
    const raw = localStorage.getItem(ONVIF_TOAST_STORAGE_KEY);
    if (raw === null) {
      return { ...DEFAULT_ONVIF_TOAST_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<OnvifToastSettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_ONVIF_TOAST_SETTINGS.enabled,
      durationSec: isFiniteNumber(parsed.durationSec)
        ? Math.min(MAX_ONVIF_TOAST_DURATION_SEC, Math.max(MIN_ONVIF_TOAST_DURATION_SEC, parsed.durationSec))
        : DEFAULT_ONVIF_TOAST_SETTINGS.durationSec,
      topicFilter: typeof parsed.topicFilter === 'string' ? parsed.topicFilter : DEFAULT_ONVIF_TOAST_SETTINGS.topicFilter,
    };
  } catch {
    return { ...DEFAULT_ONVIF_TOAST_SETTINGS };
  }
}

export function setOnvifToastSettings(settings: OnvifToastSettings): void {
  try {
    localStorage.setItem(ONVIF_TOAST_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Best-effort, same as setLogArchiveSettings().
  }
  onvifToastListeners.forEach((listener) => listener(settings));
}

/** Returns an unsubscribe function. */
export function onOnvifToastSettingsChanged(listener: OnvifToastSettingsChangeListener): () => void {
  onvifToastListeners.push(listener);
  return () => {
    const index = onvifToastListeners.indexOf(listener);
    if (index !== -1) {
      onvifToastListeners.splice(index, 1);
    }
  };
}

/** Idempotent -- guarded by `data-settings-form-mounted`, same convention
 *  as every other mount*() component here. Renders two number inputs into
 *  an existing empty container, wired to the store above. */
export function mountSettingsForm(containerId: string): void {
  const container = document.getElementById(containerId);
  if (container === null) {
    throw new Error(`mountSettingsForm: no element with id "${containerId}"`);
  }
  if (container.dataset.settingsFormMounted === 'true') {
    return;
  }
  container.classList.add('sd-settings-form');

  container.append(buildLanguageSection());

  const thresholdRow = document.createElement('div');
  thresholdRow.className = 'sd-settings-row';
  const thresholdLabel = document.createElement('label');
  thresholdLabel.htmlFor = 'settings_rotate_threshold_mb';
  translateElement(thresholdLabel, 'settings.rotateThreshold');
  const thresholdInput = document.createElement('input');
  thresholdInput.type = 'number';
  thresholdInput.id = 'settings_rotate_threshold_mb';
  thresholdInput.min = '1';
  thresholdInput.step = '1';
  thresholdRow.append(thresholdLabel, thresholdInput);

  const retentionRow = document.createElement('div');
  retentionRow.className = 'sd-settings-row';
  const retentionLabel = document.createElement('label');
  retentionLabel.htmlFor = 'settings_max_rotated_files';
  translateElement(retentionLabel, 'settings.maxRotatedFiles');
  const retentionInput = document.createElement('input');
  retentionInput.type = 'number';
  retentionInput.id = 'settings_max_rotated_files';
  retentionInput.min = '0';
  retentionInput.step = '1';
  retentionRow.append(retentionLabel, retentionInput);

  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'settings.archiveHint');

  const liveRow = document.createElement('div');
  liveRow.className = 'sd-settings-row';
  const liveLabel = document.createElement('label');
  liveLabel.htmlFor = 'settings_live_panel_max_chars';
  translateElement(liveLabel, 'settings.livePanelMax');
  const liveInput = document.createElement('input');
  liveInput.type = 'number';
  liveInput.id = 'settings_live_panel_max_chars';
  liveInput.min = '1000';
  liveInput.step = '1000';
  liveRow.append(liveLabel, liveInput);

  const pausedRow = document.createElement('div');
  pausedRow.className = 'sd-settings-row';
  const pausedLabel = document.createElement('label');
  pausedLabel.htmlFor = 'settings_paused_panel_max_chars';
  translateElement(pausedLabel, 'settings.pausedPanelMax');
  const pausedInput = document.createElement('input');
  pausedInput.type = 'number';
  pausedInput.id = 'settings_paused_panel_max_chars';
  pausedInput.min = '1000';
  pausedInput.step = '1000';
  pausedRow.append(pausedLabel, pausedInput);

  const panelHint = document.createElement('p');
  panelHint.className = 'sd-settings-hint';
  translateElement(panelHint, 'settings.panelHint');

  const toastEnabledRow = document.createElement('div');
  toastEnabledRow.className = 'sd-settings-row';
  const toastEnabledLabel = document.createElement('label');
  toastEnabledLabel.htmlFor = 'settings_onvif_toast_enabled';
  translateElement(toastEnabledLabel, 'settings.onvifToastEnabled');
  const toastEnabledInput = document.createElement('input');
  toastEnabledInput.type = 'checkbox';
  toastEnabledInput.id = 'settings_onvif_toast_enabled';
  toastEnabledRow.append(toastEnabledLabel, toastEnabledInput);

  const toastDurationRow = document.createElement('div');
  toastDurationRow.className = 'sd-settings-row';
  const toastDurationLabel = document.createElement('label');
  toastDurationLabel.htmlFor = 'settings_onvif_toast_duration_sec';
  translateElement(toastDurationLabel, 'settings.onvifToastDuration');
  const toastDurationInput = document.createElement('input');
  toastDurationInput.type = 'number';
  toastDurationInput.id = 'settings_onvif_toast_duration_sec';
  toastDurationInput.min = String(MIN_ONVIF_TOAST_DURATION_SEC);
  toastDurationInput.max = String(MAX_ONVIF_TOAST_DURATION_SEC);
  toastDurationInput.step = '1';
  toastDurationRow.append(toastDurationLabel, toastDurationInput);

  const toastFilterRow = document.createElement('div');
  toastFilterRow.className = 'sd-settings-row';
  const toastFilterLabel = document.createElement('label');
  toastFilterLabel.htmlFor = 'settings_onvif_toast_topic_filter';
  translateElement(toastFilterLabel, 'settings.onvifToastFilter');
  const toastFilterInput = document.createElement('input');
  toastFilterInput.type = 'text';
  toastFilterInput.id = 'settings_onvif_toast_topic_filter';
  translateAttribute(toastFilterInput, 'placeholder', 'settings.onvifToastFilterPlaceholder');
  toastFilterRow.append(toastFilterLabel, toastFilterInput);

  const toastHint = document.createElement('p');
  toastHint.className = 'sd-settings-hint';
  translateElement(toastHint, 'settings.onvifToastHint');

  container.append(thresholdRow, retentionRow, hint, liveRow, pausedRow, panelHint, toastEnabledRow, toastDurationRow, toastFilterRow, toastHint);

  function renderFromOnvifToastSettings(settings: OnvifToastSettings): void {
    toastEnabledInput.checked = settings.enabled;
    toastDurationInput.value = String(settings.durationSec);
    toastFilterInput.value = settings.topicFilter;
  }
  renderFromOnvifToastSettings(getOnvifToastSettings());

  function saveOnvifToastFromInputs(): void {
    const durationSec = Number(toastDurationInput.value);
    if (!isFiniteNumber(durationSec) || durationSec < MIN_ONVIF_TOAST_DURATION_SEC || durationSec > MAX_ONVIF_TOAST_DURATION_SEC) {
      return; // Same "ignore incomplete/invalid input" rule as saveFromInputs().
    }
    setOnvifToastSettings({ enabled: toastEnabledInput.checked, durationSec, topicFilter: toastFilterInput.value });
  }
  toastEnabledInput.addEventListener('change', saveOnvifToastFromInputs);
  toastDurationInput.addEventListener('change', saveOnvifToastFromInputs);
  toastFilterInput.addEventListener('change', saveOnvifToastFromInputs);
  onOnvifToastSettingsChanged(renderFromOnvifToastSettings);

  function renderFromSettings(settings: LogArchiveSettings): void {
    thresholdInput.value = String(settings.rotateThresholdMB);
    retentionInput.value = String(settings.maxRotatedFiles);
  }
  renderFromSettings(getLogArchiveSettings());

  function renderFromPanelSettings(settings: LogPanelSettings): void {
    liveInput.value = String(settings.liveMaxChars);
    pausedInput.value = String(settings.pausedMaxChars);
  }
  renderFromPanelSettings(getLogPanelSettings());

  function saveFromInputs(): void {
    const rotateThresholdMB = Number(thresholdInput.value);
    const maxRotatedFiles = Number(retentionInput.value);
    if (!isFiniteNumber(rotateThresholdMB) || rotateThresholdMB <= 0 || !isFiniteNumber(maxRotatedFiles) || maxRotatedFiles < 0) {
      return; // Ignore incomplete/invalid input rather than persisting garbage.
    }
    setLogArchiveSettings({ rotateThresholdMB, maxRotatedFiles });
  }
  thresholdInput.addEventListener('change', saveFromInputs);
  retentionInput.addEventListener('change', saveFromInputs);

  function savePanelFromInputs(): void {
    const liveMaxChars = Number(liveInput.value);
    const pausedMaxChars = Number(pausedInput.value);
    if (!isFiniteNumber(liveMaxChars) || liveMaxChars <= 0 || !isFiniteNumber(pausedMaxChars) || pausedMaxChars <= 0) {
      return; // Same "ignore incomplete/invalid input" rule as saveFromInputs().
    }
    // getLogPanelSettings() enforces the same floor on read; clamping here
    // too keeps what's persisted consistent with what's displayed.
    setLogPanelSettings({ liveMaxChars, pausedMaxChars: Math.max(liveMaxChars, pausedMaxChars) });
  }
  liveInput.addEventListener('change', savePanelFromInputs);
  pausedInput.addEventListener('change', savePanelFromInputs);

  onLogArchiveSettingsChanged(renderFromSettings);
  onLogPanelSettingsChanged(renderFromPanelSettings);

  container.dataset.settingsFormMounted = 'true';
}

/** The Language section, first in the form. Option labels for a specific
 *  language are that language's own name (never translated), so a user who
 *  picked the wrong one can still find their own. */
function buildLanguageSection(): HTMLDivElement {
  const section = document.createElement('div');
  section.id = 'settings_language';
  section.className = 'sd-settings-section';

  const heading = translateElement(document.createElement('h3'), 'settings.language.heading');

  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const label = translateElement(document.createElement('label'), 'settings.language.label');
  label.htmlFor = 'settings_language_select';
  const select = document.createElement('select');
  select.id = 'settings_language_select';
  const autoOption = document.createElement('option');
  autoOption.value = 'auto';
  translateElement(autoOption, 'settings.language.auto');
  select.append(autoOption);
  for (const language of LANGUAGES) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = language.name;
    option.lang = language.code;
    select.append(option);
  }
  row.append(label, select);

  const hint = translateElement(document.createElement('p'), 'settings.language.hint');
  hint.className = 'sd-settings-hint';

  section.append(heading, row, hint);

  select.value = getUiLanguageSetting();
  select.addEventListener('change', () => {
    setUiLanguageSetting(normalizeLanguageSetting(select.value));
  });
  onUiLanguageSettingChanged((setting) => {
    select.value = setting;
  });
  return section;
}

export interface MountSettingsDashboardTriggerOptions {
  /** id of the EXISTING button that opens the dashboard (e.g. the header's ⚙️). */
  buttonId: string;
  /** id of the EXISTING modal element (same `.modal-popup` shape as `#myModal`) to show/hide. */
  modalId: string;
}

/** Wires the settings button to open the modal, and the modal's own
 *  `.close-popup` element(s) to close it -- a dedicated modal instance, not
 *  modals.ts's window.popup() (that takes a raw HTML string and does
 *  `.innerHTML = message`, fine for its own static alert-style messages
 *  but not suited to mounting real, live-listening <input> elements). */
export function mountSettingsDashboardTrigger(config: MountSettingsDashboardTriggerOptions): void {
  const button = document.getElementById(config.buttonId);
  const modal = document.getElementById(config.modalId);
  if (button === null || modal === null) {
    throw new Error(`mountSettingsDashboardTrigger: missing "${config.buttonId}" or "${config.modalId}"`);
  }
  if (button.dataset.settingsTriggerMounted === 'true') {
    return;
  }

  button.addEventListener('click', () => {
    modal.style.display = 'block';
  });
  modal.querySelectorAll('.close-popup').forEach((closeEl) => {
    closeEl.addEventListener('click', () => {
      modal.style.display = 'none';
    });
  });

  button.dataset.settingsTriggerMounted = 'true';
}
