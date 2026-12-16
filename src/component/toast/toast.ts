// Toast notification stack -- see docs/toast-component/ (MRD/PRD/SRS/DESIGN/
// TC) for the full spec. src/shared-v2/-only; first used by
// src/shared-v2/modules/onvifEventToast.ts (SRS FR-12.9) to pop up ONVIF
// event notifications over the video.
//
// Unlike mountSwitch()/mountDisclosure() (which progressively enhance
// existing markup), this component generates its own markup: one
// position:fixed stack element appended to <body>. Being fixed, it is out of
// normal flow -- it never takes part in window.css's column-flex <body>
// layout (see CLAUDE.md's #app_header note), and it never goes inside
// #video-panel, whose size dynamicLayout.ts locks to the video element's own.
// It is only *positioned* over an anchor element's top-right corner.
//
// Every caller-supplied string is set via textContent, never innerHTML: the
// ONVIF caller passes values straight out of a camera's metadata stream.

export type ToastTone = 'info' | 'warn' | 'alarm';

export interface ToastOptions {
  /** Bold first line. */
  title: string;
  /** Optional second line. */
  message?: string;
  /** Optional third, smaller, muted line (e.g. a raw topic string). */
  detail?: string;
  /** Small right-aligned text next to the title (e.g. a time). */
  meta?: string;
  /** Left accent color. Default 'info'. */
  tone?: ToastTone;
  /** Auto-dismiss after this many ms. Default 4000. Hovering pauses it. */
  durationMs?: number;
  /** Clicking the toast body (not its × button) calls this, then dismisses. */
  onClick?: () => void;
}

export interface MountToastStackOptions {
  /** id of an EXISTING element to sit over (top-right corner). Falls back to
   *  the viewport's top-right when absent or not currently laid out. */
  anchorId?: string;
  /** Alternative to anchorId, resolved on every reposition -- for an anchor
   *  that can change (e.g. whichever player is currently selected). Takes
   *  precedence over anchorId. */
  getAnchor?: () => Element | null;
  /** Oldest toasts beyond this many are dismissed immediately. Default 3. */
  maxVisible?: number;
  /** aria-label of the stack's live region. */
  ariaLabel?: string;
  /** id given to the generated stack element. Default 'toast_stack'. */
  id?: string;
}

export interface ToastStackController {
  show(options: ToastOptions): void;
  /** Dismisses every visible toast. */
  clear(): void;
  /** Removes the stack element and its listeners. */
  destroy(): void;
}

const DEFAULT_DURATION_MS = 4000;
const DEFAULT_MAX_VISIBLE = 3;
const EDGE_GAP_PX = 12;
/** Fallback for the leave animation, in case transitionend never fires
 *  (reduced motion, element hidden, ...). */
const LEAVE_FALLBACK_MS = 250;

interface ActiveToast {
  element: HTMLElement;
  timer: number | null;
  /** ms left on the auto-dismiss timer; re-armed from here on mouseleave. */
  remainingMs: number;
  startedAt: number;
  leaving: boolean;
}

export function mountToastStack(config: MountToastStackOptions = {}): ToastStackController {
  const stackId = config.id ?? 'toast_stack';
  const existing = document.getElementById(stackId);
  if (existing !== null) {
    existing.remove();
  }

  const stack = document.createElement('div');
  stack.id = stackId;
  stack.className = 'toast-stack';
  stack.setAttribute('role', 'region');
  stack.setAttribute('aria-live', 'polite');
  stack.setAttribute('aria-label', config.ariaLabel ?? 'Notifications');
  document.body.appendChild(stack);

  const maxVisible = Math.max(1, config.maxVisible ?? DEFAULT_MAX_VISIBLE);
  const active: ActiveToast[] = [];

  let observedAnchor: Element | null = null;
  const onResize = (): void => reposition();
  const resizeObserver: ResizeObserver | null = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;

  function resolveAnchor(): Element | null {
    if (config.getAnchor !== undefined) {
      return config.getAnchor();
    }
    return config.anchorId !== undefined ? document.getElementById(config.anchorId) : null;
  }

  function reposition(): void {
    const anchor = resolveAnchor();
    if (anchor !== observedAnchor && resizeObserver !== null) {
      if (observedAnchor !== null) {
        resizeObserver.unobserve(observedAnchor);
      }
      if (anchor !== null) {
        resizeObserver.observe(anchor);
      }
      observedAnchor = anchor;
    }
    const rect = anchor?.getBoundingClientRect();
    if (rect === undefined || rect.width === 0 || rect.height === 0) {
      stack.style.top = `${EDGE_GAP_PX}px`;
      stack.style.right = `${EDGE_GAP_PX}px`;
      return;
    }
    // Clamp to the viewport so a partly scrolled-away anchor still leaves
    // the stack on screen.
    stack.style.top = `${Math.max(EDGE_GAP_PX, rect.top + EDGE_GAP_PX)}px`;
    stack.style.right = `${Math.max(EDGE_GAP_PX, window.innerWidth - rect.right + EDGE_GAP_PX)}px`;
  }

  window.addEventListener('resize', onResize);
  reposition();

  function dismiss(toast: ActiveToast): void {
    if (toast.leaving) {
      return;
    }
    toast.leaving = true;
    if (toast.timer !== null) {
      window.clearTimeout(toast.timer);
      toast.timer = null;
    }
    const index = active.indexOf(toast);
    if (index !== -1) {
      active.splice(index, 1);
    }
    toast.element.classList.add('toast--leaving');
    let removed = false;
    const remove = (): void => {
      if (!removed) {
        removed = true;
        toast.element.remove();
      }
    };
    toast.element.addEventListener('transitionend', remove, { once: true });
    window.setTimeout(remove, LEAVE_FALLBACK_MS);
  }

  function arm(toast: ActiveToast): void {
    toast.startedAt = Date.now();
    toast.timer = window.setTimeout(() => dismiss(toast), toast.remainingMs);
  }

  function show(options: ToastOptions): void {
    reposition();

    const element = document.createElement('div');
    element.className = `toast toast--${options.tone ?? 'info'}`;
    element.setAttribute('role', 'status');

    const head = document.createElement('div');
    head.className = 'toast-head';
    const title = document.createElement('span');
    title.className = 'toast-title';
    title.textContent = options.title;
    head.appendChild(title);
    if (options.meta !== undefined && options.meta !== '') {
      const meta = document.createElement('span');
      meta.className = 'toast-meta';
      meta.textContent = options.meta;
      head.appendChild(meta);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.textContent = '×';
    head.appendChild(close);
    element.appendChild(head);

    if (options.message !== undefined && options.message !== '') {
      const message = document.createElement('div');
      message.className = 'toast-message';
      message.textContent = options.message;
      element.appendChild(message);
    }
    if (options.detail !== undefined && options.detail !== '') {
      const detail = document.createElement('div');
      detail.className = 'toast-detail';
      detail.textContent = options.detail;
      element.appendChild(detail);
    }

    const toast: ActiveToast = {
      element,
      timer: null,
      remainingMs: Math.max(500, options.durationMs ?? DEFAULT_DURATION_MS),
      startedAt: 0,
      leaving: false,
    };

    close.addEventListener('click', (event) => {
      event.stopPropagation();
      dismiss(toast);
    });
    if (options.onClick !== undefined) {
      const onClick = options.onClick;
      element.classList.add('toast--clickable');
      element.addEventListener('click', () => {
        onClick();
        dismiss(toast);
      });
    }
    element.addEventListener('mouseenter', () => {
      if (toast.timer !== null && !toast.leaving) {
        window.clearTimeout(toast.timer);
        toast.timer = null;
        toast.remainingMs = Math.max(0, toast.remainingMs - (Date.now() - toast.startedAt));
      }
    });
    element.addEventListener('mouseleave', () => {
      if (toast.timer === null && !toast.leaving) {
        // Give the reader a moment after leaving, even if time had run out.
        toast.remainingMs = Math.max(toast.remainingMs, 1000);
        arm(toast);
      }
    });

    // Newest on top.
    stack.insertBefore(element, stack.firstChild);
    active.push(toast);
    while (active.length > maxVisible) {
      dismiss(active[0]);
    }
    arm(toast);
  }

  function clear(): void {
    [...active].forEach(dismiss);
  }

  function destroy(): void {
    clear();
    window.removeEventListener('resize', onResize);
    resizeObserver?.disconnect();
    stack.remove();
  }

  return { show, clear, destroy };
}
