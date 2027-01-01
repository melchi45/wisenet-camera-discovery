// Video analysis: "Download", "From a file…" and "Delete from this PC" for a model
// that is not in the extension (docs/video-analysis/ FR-8, FR-10).

import { t, translateElement, type MessageKey } from '../../../component/i18n/i18n';
import { deleteModel, downloadModel, hasModel, MODELS, saveModel, WrongModelError, type StoredModel } from './models';

export interface ModelFile {
  /** The state line and the buttons. */
  elements: HTMLElement[];
  isBusy(): boolean;
  render(): Promise<void>;
  /** What went wrong is told no longer. */
  forgetProblem(): void;
}

interface Options {
  /** Of the ids. */
  prefix: string;
  /** The one that it is about now. */
  nameOf(): StoredModel;
  missing: MessageKey;
  /** A model came or went; `name` is null after a deletion. */
  onChanged(name: StoredModel | null): void;
  onRender?(): void;
}

function makeButton(id: string, key: MessageKey): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  translateElement(button, key);
  return button;
}

export function makeModelFile({ prefix, nameOf, missing, onChanged, onRender }: Options): ModelFile {
  const state = document.createElement('p');
  state.id = `${prefix}_state`;
  state.className = 'sd-settings-hint';
  state.setAttribute('role', 'status');
  const [download, choose, remove] = [makeButton(`${prefix}_download`, 'settings.analysis.download'), makeButton(`${prefix}_choose`, 'settings.analysis.choose'), makeButton(`${prefix}_delete`, 'settings.analysis.delete')];
  const file = document.createElement('input');
  file.type = 'file';
  file.id = `${prefix}_file`;
  file.accept = '.onnx';
  file.hidden = true;
  const buttons = document.createElement('div');
  buttons.className = 'sd-settings-row';
  buttons.append(download, choose, remove, file);

  let isBusy = false;
  let problem = (): string => '';

  const render = async (): Promise<void> => {
    const name = nameOf();
    const isHere = await hasModel(name);
    if (name !== nameOf()) return;
    buttons.hidden = name === 'nano';
    download.hidden = choose.hidden = isHere;
    download.disabled = choose.disabled = isBusy;
    remove.hidden = !isHere;
    if (!isBusy) state.textContent = problem() || (name === 'nano' ? '' : t(isHere ? 'settings.analysis.here' : missing, { size: Math.round(MODELS[name].bytes / 1e6) }));
    onRender?.();
  };

  const get = async (work: () => Promise<StoredModel>): Promise<void> => {
    isBusy = true;
    problem = () => '';
    void render();
    try {
      onChanged(await work());
    } catch (error) {
      const reason = String((error as Error)?.message ?? error);
      problem = () => (error instanceof WrongModelError ? t('settings.analysis.wrongFile') : t('settings.analysis.failed', { reason }));
    }
    isBusy = false;
    void render();
  };

  download.addEventListener('click', () => {
    const name = nameOf();
    void get(async () => {
      await downloadModel(name, (part) => { state.textContent = t('settings.analysis.loading', { percent: Math.floor(part * 100) }); });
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
    void deleteModel(nameOf()).then(() => {
      onChanged(null);
      return render();
    });
  });
  return { elements: [state, buttons], isBusy: () => isBusy, render, forgetProblem: () => { problem = () => ''; } };
}
