// Video analysis: "Suggest the same person on other cameras", in the section of
// the ⚙️ Settings dashboard that engineSettings.ts makes (FR-10). Off at first.

import { onLocaleChanged, translateElement } from '../../../component/i18n/i18n';
import { makeModelFile } from './modelFile';

const PREFIX = 'settings_people';

/** `change` is also called when the model came or went. */
export function mountPeopleSettings(sectionId: string, isOn: () => boolean, change: (on: boolean) => void): void {
  const section = document.getElementById(sectionId);
  if (section === null || document.getElementById(`${PREFIX}_enabled`) !== null) return;
  const row = document.createElement('div');
  row.className = 'sd-settings-row';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.id = `${PREFIX}_enabled`;
  const label = document.createElement('label');
  label.htmlFor = box.id;
  translateElement(label, 'people.enable');
  row.append(box, label);
  const hint = document.createElement('p');
  hint.className = 'sd-settings-hint';
  translateElement(hint, 'people.hint');

  const model = makeModelFile({ prefix: PREFIX, nameOf: () => 'people', missing: 'people.missing', onChanged: () => change(isOn()) });
  const render = (): void => {
    box.checked = isOn();
    model.elements.forEach((element) => { element.hidden = !isOn(); });
    if (isOn() && !model.isBusy()) void model.render();
  };
  box.addEventListener('change', () => {
    change(box.checked);
    model.forgetProblem();
    render();
  });
  section.append(row, hint, ...model.elements);
  onLocaleChanged(render);
  render();
}
