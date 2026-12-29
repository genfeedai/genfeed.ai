import { icons } from '~platforms/ui/icons';
import { createShadowHost, GENFEED_FONT_STACK } from '~platforms/ui/tokens';

const PANEL_WIDTH_PX = 320;
const VIEWPORT_MARGIN_PX = 12;
const ANCHOR_GAP_PX = 8;
const KEY_EVENTS = ['keydown', 'keypress', 'keyup'] as const;

const PANEL_CSS = `
  :host { all: initial; position: fixed; z-index: 2147483646; font-family: ${GENFEED_FONT_STACK}; }
  .panel {
    box-sizing: border-box; width: ${PANEL_WIDTH_PX}px; max-height: 420px; overflow: auto;
    padding: 12px; border-radius: 16px; border: 1px solid var(--border);
    background: var(--card); color: var(--text); box-shadow: var(--shadow);
  }
  .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
  .title { font-size: 15px; font-weight: 700; }
  .close {
    display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px;
    border: 0; border-radius: 9999px; background: transparent; color: var(--muted); cursor: pointer;
  }
  .close:hover, .close:focus-visible { background: var(--hover); outline: none; }
  .close svg { width: 18px; height: 18px; }
  .note { margin: 4px 0 8px; color: var(--muted); font-size: 13px; line-height: 18px; }
  .note[data-error] { color: var(--error); }
  .open {
    display: inline-block; margin-top: 8px; text-decoration: none; padding: 6px 14px; border: 1px solid var(--border); border-radius: 9999px;
    background: transparent; color: var(--text); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  .open:hover, .open:focus-visible { background: var(--hover); outline: none; }
`;

interface PanelOptions {
  /** The button the panel opens beside; centered when there is none. */
  anchor: Element | null;
  css?: string;
  id: string;
  /** Shown under the title; hidden when empty. */
  note: string;
  title: string;
}

interface Panel {
  dismiss: () => void;
  host: HTMLDivElement;
  note: HTMLParagraphElement;
  panel: HTMLDivElement;
  showNote: (text: string, isError?: boolean) => void;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Places the panel beside its button, inside the viewport. */
function place(host: HTMLElement, anchor: Element | null): void {
  const rect = anchor?.getBoundingClientRect();
  const width = Math.min(
    PANEL_WIDTH_PX,
    window.innerWidth - 2 * VIEWPORT_MARGIN_PX,
  );
  const left = rect
    ? Math.min(
        Math.max(rect.right - width, VIEWPORT_MARGIN_PX),
        window.innerWidth - width - VIEWPORT_MARGIN_PX,
      )
    : (window.innerWidth - width) / 2;
  host.style.left = `${left}px`;
  if (rect && rect.top > window.innerHeight / 2) {
    host.style.bottom = `${window.innerHeight - rect.top + ANCHOR_GAP_PX}px`;
  } else {
    host.style.top = `${(rect?.bottom ?? VIEWPORT_MARGIN_PX) + ANCHOR_GAP_PX}px`;
  }
}

/**
 * A small dialog over the page, beside the button that opened it. Escape, a
 * click outside it and its close button dismiss it. One per id is open at a time.
 */
export function openPanel({
  anchor,
  css = '',
  id,
  note: noteText,
  title,
}: PanelOptions): Panel {
  document.getElementById(id)?.remove();
  const { host, root } = createShadowHost({ css: `${PANEL_CSS}${css}`, id });
  const panel = element('div', 'panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', title);
  const head = element('div', 'head');
  const close = element('button', 'close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  close.innerHTML = icons.x;
  head.append(element('span', 'title', title), close);
  const note = element('p', 'note', noteText);
  note.setAttribute('role', 'status');
  note.hidden = !noteText;
  panel.append(head, note);
  root.appendChild(panel);
  place(host, anchor);
  document.body.appendChild(host);

  const dismiss = (): void => {
    host.remove();
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onOutside, true);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') dismiss();
  };
  const onOutside = (event: PointerEvent): void => {
    if (!event.composedPath().includes(host)) dismiss();
  };
  close.addEventListener('click', dismiss);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onOutside, true);
  // The site sees keys typed here as typed on the page and would run its shortcuts.
  for (const type of KEY_EVENTS)
    host.addEventListener(type, (event) => event.stopPropagation());

  const showNote = (text: string, isError = false): void => {
    note.textContent = text;
    note.toggleAttribute('data-error', isError);
    note.setAttribute('role', isError ? 'alert' : 'status');
    note.hidden = false;
  };

  return { dismiss, host, note, panel, showNote };
}
