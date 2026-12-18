const TEXT_ENTRY_SELECTOR =
  'input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"]), textarea, select, [contenteditable="true"]';

const OPEN_LAYER_SELECTOR = ['menu', 'listbox', 'dialog', 'alertdialog']
  .map((role) => `[role="${role}"][data-state="open"]`)
  .join(', ');

/**
 * Whether focus is in a text field, or in an open menu or dialog, outside
 * `element`. Taking it would redirect typing, or close the menu.
 */
export function isTypingOutside(element: HTMLElement): boolean {
  const { activeElement } = element.ownerDocument;
  if (activeElement === null || element.contains(activeElement)) {
    return false;
  }
  const layer = activeElement.closest(OPEN_LAYER_SELECTOR);
  return (
    activeElement.matches(TEXT_ENTRY_SELECTOR) ||
    (layer !== null && !layer.contains(element))
  );
}
