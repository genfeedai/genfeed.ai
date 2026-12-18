const TEXT_ENTRY_SELECTOR =
  'input:not([type="button"], [type="checkbox"], [type="radio"], [type="submit"]), textarea, select, [contenteditable="true"]';

/** Whether focus is in a text field outside `element`, so taking it would redirect typing. */
export function isTypingOutside(element: HTMLElement): boolean {
  const { activeElement } = element.ownerDocument;
  return (
    activeElement !== null &&
    !element.contains(activeElement) &&
    activeElement.matches(TEXT_ENTRY_SELECTOR)
  );
}
