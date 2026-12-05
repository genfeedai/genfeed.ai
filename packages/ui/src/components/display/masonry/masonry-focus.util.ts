const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function isFocusableElement(element: HTMLElement): boolean {
  if (
    element.hasAttribute('disabled') ||
    element.getAttribute('aria-hidden') === 'true' ||
    element.tabIndex < 0 ||
    element.closest('[hidden], [inert]') !== null
  ) {
    return false;
  }
  return true;
}

/**
 * Returns focusable elements inside `root` in DOM order.
 */
export function queryFocusableElements(root: ParentNode): HTMLElement[] {
  const candidates = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  const result: HTMLElement[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (isFocusableElement(candidates[i])) {
      result.push(candidates[i]);
    }
  }
  return result;
}

/**
 * Resolves the item index of the direct masonry tile wrapper containing `target`.
 */
export function findDirectTileIndex(
  target: EventTarget | null,
  container: HTMLElement,
): number | null {
  let node = target instanceof Element ? target : null;
  while (node && node !== container) {
    if (node.parentElement === container) {
      const raw = (node as HTMLElement).dataset.masonryIndex;
      if (raw === undefined) {
        return null;
      }
      const parsed = Number(raw);
      return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * Finds the next item index in `direction` that is not already mounted.
 */
export function findNextUnmountedIndex(
  startIndex: number,
  direction: 1 | -1,
  itemCount: number,
  mountedIndices: ReadonlySet<number>,
): number | null {
  for (
    let index = startIndex + direction;
    index >= 0 && index < itemCount;
    index += direction
  ) {
    if (!mountedIndices.has(index)) {
      return index;
    }
  }
  return null;
}

/**
 * Moves focus to the next/previous focusable element outside `container` when
 * a boundary keyboard probe exhausts all remaining items without finding a
 * focusable tile, ensuring focus is never trapped inside the grid.
 */
export function focusOutsideContainer(
  container: HTMLElement,
  direction: 1 | -1,
): void {
  const docFocusables = queryFocusableElements(document);
  if (direction === 1) {
    for (let i = 0; i < docFocusables.length; i++) {
      const candidate = docFocusables[i];
      if (
        !container.contains(candidate) &&
        container.compareDocumentPosition(candidate) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ) {
        candidate.focus();
        return;
      }
    }
    return;
  }

  for (let i = docFocusables.length - 1; i >= 0; i--) {
    const candidate = docFocusables[i];
    if (
      !container.contains(candidate) &&
      container.compareDocumentPosition(candidate) &
        Node.DOCUMENT_POSITION_PRECEDING
    ) {
      candidate.focus();
      return;
    }
  }
}
