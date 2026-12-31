// Shared behavior of the page's `.modal-popup` dialogs: close button, click
// on the backdrop, Escape, and focus back to where it was.

export interface DialogController {
  open(focus?: HTMLElement): void;
  close(): void;
  isOpen(): boolean;
}

/** The last one is on top. */
const opened: HTMLElement[] = [];

export function setupDialog(id: string, onClosed: () => void = () => {}): DialogController {
  const modal = document.getElementById(id) as HTMLElement;
  let opener: HTMLElement | null = null;
  const isOpen = (): boolean => modal.style.display === 'block';
  const close = (): void => {
    modal.style.display = 'none';
    if (opened.includes(modal)) opened.splice(opened.indexOf(modal), 1);
    if (opener !== null && opener.isConnected) opener.focus();
    opener = null;
    onClosed();
  };
  modal.querySelector('.close-popup')!.addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
  // On the document: a button that disables itself drops the focus out of the dialog.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || opened.at(-1) !== modal) return;
    close();
    event.stopImmediatePropagation(); // or the dialog below would be on top, and close too
  });
  return {
    open(focus) {
      opener = document.activeElement as HTMLElement | null;
      modal.style.display = 'block';
      if (!opened.includes(modal)) opened.push(modal);
      focus?.focus();
    },
    close,
    isOpen,
  };
}
