import type { RefCallback } from 'react';
import { isEditableTarget } from '@/lib/keyboard/is-editable-target';

const POPUP_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"]';

function isPopupTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(POPUP_SELECTOR) !== null;
}

/**
 * Single-key shortcuts, by lower-case key name. A key that is held down counts
 * once, so leaning on "approve" can never run through the queue. They work
 * anywhere on the page while the element that takes the returned ref is shown.
 */
export function useReviewKeys(
  handlers: Readonly<Record<string, (() => void) | undefined>>,
): RefCallback<HTMLElement> {
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      isEditableTarget(event.target) ||
      isPopupTarget(event.target)
    ) {
      return;
    }
    const key = event.key.toLowerCase();
    const handler = Object.hasOwn(handlers, key) ? handlers[key] : undefined;
    if (!handler) return;
    event.preventDefault();
    handler();
  };

  return (element) => {
    if (!element) return;
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  };
}
