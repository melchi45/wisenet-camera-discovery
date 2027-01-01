// Video analysis: "Video analysis", a section of the ⚙️ Settings dashboard
// (docs/video-analysis/ FR-8, FR-9), extension only: model, graphics card, parts.

import { onLocaleChanged, t, translateElement, type MessageKey } from '../../../component/i18n/i18n';
import { engineText } from './analysisEngine';
import { DETAILS, DEVICES, type AnalysisSettings } from './analysisSettings';
import { makeModelFile } from './modelFile';
import { MODEL_NAMES, type ModelName } from './models';

declare var IS_EXTENSION: boolean;

const PREFIX = 'settings_analysis';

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
  const file = makeModelFile({
    prefix: PREFIX,
    nameOf: () => settings().model,
    missing: 'settings.analysis.missing',
    // The file can be another one of the models: then that is the chosen one.
    onChanged: (name) => change(name === null || name === 'people' ? {} : { model: name }),
    onRender: () => render(),
  });
  const used = document.createElement('p');
  used.id = `${PREFIX}_used`;
  used.className = 'sd-settings-hint';
  section.append(heading, model.row, ...file.elements, hint('settings.analysis.modelHint'), device.row, hint('settings.analysis.deviceHint'), detail.row, hint('settings.analysis.detailHint'), used);
  container.append(section);

  const render = (): void => {
    const { model: name, device: usedDevice, detail: usedDetail } = settings();
    [model.select.value, device.select.value, detail.select.value] = [name, usedDevice, usedDetail];
    model.select.disabled = file.isBusy();
    const last = engineText();
    used.textContent = last === '' ? '' : t('settings.analysis.used', { what: last });
  };

  const changed = (next: Partial<AnalysisSettings>): void => {
    file.forgetProblem();
    change(next);
    void file.render();
  };
  model.select.addEventListener('change', () => changed({ model: model.select.value as ModelName }));
  device.select.addEventListener('change', () => changed({ device: device.select.value as AnalysisSettings['device'] }));
  detail.select.addEventListener('change', () => changed({ detail: detail.select.value as AnalysisSettings['detail'] }));
  // The last used values change while it works; read when someone looks.
  section.addEventListener('pointerenter', () => void file.render());
  container.addEventListener('focusin', () => void file.render());
  onLocaleChanged(() => void file.render());
  void file.render();
}
