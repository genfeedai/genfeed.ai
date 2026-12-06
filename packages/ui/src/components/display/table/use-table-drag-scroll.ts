'use client';

import type { MouseEvent, PointerEvent } from 'react';
import { useCallback, useRef } from 'react';

const INTERACTIVE_TARGET_SELECTOR =
  'button, a, input, textarea, select, [role="checkbox"], [role="combobox"], [role="button"], [role="menuitem"], [role="switch"], [contenteditable="true"]';

const DRAG_IGNORE_SELECTOR = `${INTERACTIVE_TARGET_SELECTOR}, [draggable="true"]`;

const DRAG_THRESHOLD_PX = 6;

/**
 * True when an event originated inside an interactive control (including an
 * `<svg>` or `<path>` nested inside a button or link). Uses `Element` rather
 * than `HTMLElement` because SVG elements are `Element` instances, not
 * `HTMLElement` instances.
 */
export function isInteractiveTableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(INTERACTIVE_TARGET_SELECTOR) !== null
  );
}

interface DragScrollHandlers {
  onClickCapture?: (event: MouseEvent<HTMLDivElement>) => void;
  onLostPointerCapture?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: PointerEvent<HTMLDivElement>) => void;
}

/**
 * Horizontal mouse drag-to-scroll for wide dense tables. Touch keeps native
 * scrolling; interactive controls and draggable elements are never captured.
 */
export function useTableDragScroll(isEnabled: boolean): DragScrollHandlers {
  const dragPointerId = useRef<number | null>(null);
  const dragStartX = useRef(0);
  const dragStartScrollLeft = useRef(0);
  const didDrag = useRef(false);

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      didDrag.current = false;
      const viewport = event.currentTarget;
      if (
        event.pointerType !== 'mouse' ||
        event.button !== 0 ||
        viewport.scrollWidth <= viewport.clientWidth ||
        !(event.target instanceof Element) ||
        event.target.closest(DRAG_IGNORE_SELECTOR)
      ) {
        return;
      }
      dragPointerId.current = event.pointerId;
      dragStartX.current = event.clientX;
      dragStartScrollLeft.current = viewport.scrollLeft;
    },
    [],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (dragPointerId.current !== event.pointerId) {
        return;
      }
      const distance = event.clientX - dragStartX.current;
      if (!didDrag.current && Math.abs(distance) < DRAG_THRESHOLD_PX) {
        return;
      }
      if (!didDrag.current) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      didDrag.current = true;
      event.currentTarget.dataset.dragging = 'true';
      event.currentTarget.scrollLeft = dragStartScrollLeft.current - distance;
      event.preventDefault();
    },
    [],
  );

  const handlePointerEnd = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (dragPointerId.current !== event.pointerId) {
        return;
      }
      dragPointerId.current = null;
      delete event.currentTarget.dataset.dragging;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    },
    [],
  );

  const handleClickCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (didDrag.current && event.detail !== 0) {
        didDrag.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [],
  );

  if (!isEnabled) {
    return {};
  }

  return {
    onClickCapture: handleClickCapture,
    onLostPointerCapture: handlePointerEnd,
    onPointerCancel: handlePointerEnd,
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerEnd,
  };
}
