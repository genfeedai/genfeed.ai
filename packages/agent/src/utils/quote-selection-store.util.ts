import { findQuotedMessage } from '@genfeedai/agent/utils/thread-quote.util';

/** Selected message text and where its last line ends, inside the root. */
export interface QuoteSelection {
  left: number;
  text: string;
  top: number;
}

/** The Quote button: pressing it must not hide it before the click lands. */
const QUOTE_CONTROL_SELECTOR = '[data-quote-control]';

const POINTER_END_EVENTS = ['pointerup', 'pointercancel'] as const;

/**
 * Follows the browser's text selection inside one element, for
 * `useSyncExternalStore`. It reports nothing while the pointer is held down, so
 * the Quote button never gets in the way of a drag. Offsets are inside the
 * root, which scrolls with the messages.
 */
export function createQuoteSelectionStore() {
  let root: HTMLElement | null = null;
  let isPointerDown = false;
  let current: QuoteSelection | null = null;

  const read = (): QuoteSelection | null => {
    const selection = window.getSelection();
    const message = findQuotedMessage(selection);
    if (isPointerDown || !root || !selection || !message) return null;
    if (!root.contains(message)) return null;

    const text = selection.toString().trim();
    const range = selection.getRangeAt(0).getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    const next = {
      left: Math.round(range.left - bounds.left),
      text,
      top: Math.round(range.bottom - bounds.top),
    };
    const isSame =
      current?.text === next.text &&
      current.left === next.left &&
      current.top === next.top;
    return isSame ? current : next;
  };

  return {
    getSnapshot: (): QuoteSelection | null => {
      current = read();
      return current;
    },
    setRoot: (element: HTMLElement | null): void => {
      root = element;
    },
    subscribe: (notify: () => void): (() => void) => {
      const handlePointerDown = (event: PointerEvent) => {
        if (
          event.target instanceof Element &&
          event.target.closest(QUOTE_CONTROL_SELECTOR)
        ) {
          return;
        }
        isPointerDown = true;
        notify();
      };
      const handlePointerEnd = () => {
        isPointerDown = false;
        notify();
      };
      document.addEventListener('selectionchange', notify);
      document.addEventListener('pointerdown', handlePointerDown);
      for (const event of POINTER_END_EVENTS) {
        document.addEventListener(event, handlePointerEnd);
      }
      return () => {
        document.removeEventListener('selectionchange', notify);
        document.removeEventListener('pointerdown', handlePointerDown);
        for (const event of POINTER_END_EVENTS) {
          document.removeEventListener(event, handlePointerEnd);
        }
      };
    },
  };
}
