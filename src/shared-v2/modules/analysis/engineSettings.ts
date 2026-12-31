// Video analysis: "Video analysis", a section of the ⚙️ Settings dashboard
// (docs/video-analysis/ FR-8, FR-9), extension only: model, graphics card, parts.

import { onLocaleChanged, t, translateElement, type MessageKey } from '../../../component/i18n/i18n';
import { engineText } from './analysisEngine';
import { DETAILS, DEVICES, type AnalysisSettings } from './analysisSettings';
import { deleteModel, downloadModel, hasModel, MODEL_NAMES, MODELS, saveModel, WrongModelError, type ModelName } from './models';

declare var IS_EXTENSION: boolean;

const PREFIX = 'settings_analysis';
const megabytes = (name: ModelName): number => Math.round(MODELS[name].bytes / 1e6);

function hint(key: MessageKey): HTMLElement {
  const text = document.createElement('p');
  text.className = 'sd-settings-hint';
  translateElement(text, key);
  return text;
}

function selectRow(id: string, label: MessageKey, options: readonly { value: string; text: MessageKey }[]): { row: HTMLElement; select: HTMLSelectElement } {
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const select = document.createElement('select');
  select.id = `${PREFIX}_${id}`;
  for (const { value, text } of options) {
    const option = document.createElement('option');
    option.value = value;
    translateElement(option, text);
    select.append(option);
  }
  const labelElement = document.createElement('label');
  labelElement.htmlFor = select.id;
  translateElement(labelElement, label);
  row.append(labelElement, select);
  return { row, select };
}

function makeButton(id: string, key: MessageKey): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = `${PREFIX}_${id}`;
  translateElement(button, key);
  return button;
}

/** `change` keeps the settings and starts a running analysis again. */
export function mountAnalysisSettings(containerId: string, settings: () => AnalysisSettings, change: (next: Partial<AnalysisSettings>) => void): void {
  const container = document.getElementById(containerId);
  if (typeof IS_EXTENSION === 'undefined' || !IS_EXTENSION || container === null || container.querySelector(`#${PREFIX}`) !== null) return;

  const section = document.createElement('div');
  section.id = PREFIX;
  section.className = 'sd-settings-section';
  const heading = document.createElement('h3');
  translateElement(heading, 'settings.analysis.heading');
  const model = selectRow('model', 'settings.analysis.model', MODEL_NAMES.map((name) => ({ value: name, text: `analysis.model.${name}` as const })));
  const device = selectRow('device', 'settings.analysis.device', DEVICES.map((name) => ({ value: name, text: `settings.analysis.device.${name}` as const })));
  const detail = selectRow('detail', 'settings.analysis.detail', DETAILS.map((name) => ({ value: name, text: `settings.analysis.detail.${name}` as const })));
  const state = document.createElement('p');
  state.id = `${PREFIX}_state`;
  state.className = 'sd-settings-hint';
  state.setAttribute('role', 'status');
  const [download, choose, remove] = [makeButton('download', 'settings.analysis.download'), makeButton('choose', 'settings.analysis.choose'), makeButton('delete', 'settings.analysis.delete')];
  const file = document.createElement('input');
  file.type = 'file';
  file.id = `${PREFIX}_file`;
  file.accept = '.onnx';
  file.hidden = true;
  const buttons = document.createElement('div');
  buttons.className = 'sd-settings-row';
  buttons.append(download, choose, remove, file);
  const used = document.createElement('p');
  used.id = `${PREFIX}_used`;
  used.className = 'sd-settings-hint';
  section.append(heading, model.row, state, buttons, hint('settings.analysis.modelHint'), device.row, hint('settings.analysis.deviceHint'), detail.row, hint('settings.analysis.detailHint'), used);
  container.append(section);

  let running: AbortController | null = null;
  let problem = (): string => '';

  const render = async (): Promise<void> => {
    const { model: name, device: usedDevice, detail: usedDetail } = settings();
    [model.select.value, device.select.value, detail.select.value] = [name, usedDevice, usedDetail];
    const isHere = await hasModel(name);
    if (name !== settings().model) return;
    const isBusy = running !== null;
    model.select.disabled = isBusy;
    buttons.hidden = name === 'nano';
    download.hidden = isHere;
    download.disabled = isBusy;
    choose.hidden = isHere;
    choose.disabled = isBusy;
    remove.hidden = !isHere;
    if (!isBusy) {
      state.textContent = problem() || (name === 'nano' ? '' : t(isHere ? 'settings.analysis.here' : 'settings.analysis.missing', { size: megabytes(name) }));
      const last = engineText();
      used.textContent = last === '' ? '' : t('settings.analysis.used', { what: last });
    }
  };

  /** A model came or went: also a running analysis has to know. */
  const get = async (work: (signal: AbortSignal) => Promise<ModelName>): Promise<void> => {
    running = new AbortController();
    problem = () => '';
    void render();
    try {
      const name = await work(running.signal);
      change({ model: name });
    } catch (error) {
      const reason = String((error as Error)?.message ?? error);
      problem = () => (error instanceof WrongModelError ? t('settings.analysis.wrongFile') : t('settings.analysis.failed', { reason }));
    }
    running = null;
    void render();
  };

  download.addEventListener('click', () => {
    const name = settings().model;
    void get(async (signal) => {
      await downloadModel(name, (part) => { state.textContent = t('settings.analysis.loading', { percent: Math.floor(part * 100) }); }, signal);
      return name;
    });
  });
  choose.addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (chosen !== undefined) void get(async () => saveModel(await chosen.arrayBuffer()));
  });
  remove.addEventListener('click', () => {
    void deleteModel(settings().model).then(() => {
      change({});
      return render();
    });
  });
  const changed = (next: Partial<AnalysisSettings>): void => {
    problem = () => '';
    change(next);
    void render();
  };
  model.select.addEventListener('change', () => changed({ model: model.select.value as ModelName }));
  device.select.addEventListener('change', () => changed({ device: device.select.value as AnalysisSettings['device'] }));
  detail.select.addEventListener('change', () => changed({ detail: detail.select.value as AnalysisSettings['detail'] }));
  // The last used values change while it works; read when someone looks.
  section.addEventListener('pointerenter', () => void render());
  container.addEventListener('focusin', () => { if (running === null) void render(); });
  onLocaleChanged(() => void render());
  void render();
}
