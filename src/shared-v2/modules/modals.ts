// Modals -- SRS FR-13.

import { t } from '../../component/i18n/i18n';

/** Opens the message dialog. Text only: a camera's error text must not be read
 *  as markup, so this doesn't go through window.popup()'s innerHTML. */
/** FR-2.17: nobody may be there to close a dialog during a camera tour. */
let quiet = false;

export function setMessagesQuiet(value: boolean): void {
  quiet = value;
}

export function showMessage(...lines: string[]): void {
  if (quiet) {
    console.warn('Not shown during the camera tour:', ...lines);
    return;
  }
  const heading = document.createElement('h4');
  lines.forEach((line, i) => {
    if (i > 0) heading.append(document.createElement('br'));
    heading.append(line);
  });
  document.querySelectorAll('.message').forEach((el) => {
    const body = document.createElement('div');
    body.append(heading.cloneNode(true));
    el.replaceChildren(body);
  });
  (document.getElementById('myModal') as HTMLElement).style.display = 'block';
}

export function showError(code: number, message: string): void {
  showMessage(t('dialog.errorCode', { code: (window as any).toHex(code) }), t('dialog.error', { message }));
}

export function setupModals(): void {
  document.querySelectorAll('.close-popup').forEach((el) => {
    el.addEventListener('click', () => {
      (document.getElementById('myModal') as HTMLElement).style.display = 'none';
      (document.getElementById('myCapture') as HTMLElement).style.display = 'none';
    });
  });

  (window as any).popup = function (message: string) {
    document.querySelectorAll('.message').forEach((el) => {
      el.innerHTML = message;
    });
    (document.getElementById('myModal') as HTMLElement).style.display = 'block';
  };

  (window as any).capture = function () {
    (document.getElementById('myCapture') as HTMLElement).style.display = 'block';
  };
}
