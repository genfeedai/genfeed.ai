'use client';

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

/** Pointer rests this long on a slot before its preview opens. */
const PREVIEW_DELAY_MS = 250;
const PREVIEW_WIDTH = 288;
const PREVIEW_GAP = 8;

const OPEN_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg>';

export interface EventPreviewAnchor<T> {
  item: T;
  rect: DOMRect;
}

/** The hover arrow on a slot that goes straight to the post. */
export function createOpenButton(label: string, onOpen: () => void) {
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'gen-calendar-event-open';
  open.title = label;
  open.setAttribute('aria-label', label);
  open.innerHTML = OPEN_ICON_SVG;
  open.addEventListener('click', (event) => {
    event.stopPropagation();
    onOpen();
  });
  return open;
}

/** Beside the slot, on the side with room; the popover keeps itself in the window. */
export function EventPreviewPopover({
  anchorRect,
  children,
}: {
  anchorRect: DOMRect;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const fitsRight =
    anchorRect.right + PREVIEW_GAP + PREVIEW_WIDTH <= window.innerWidth;
  const left = fitsRight
    ? anchorRect.right + PREVIEW_GAP
    : Math.max(PREVIEW_GAP, anchorRect.left - PREVIEW_GAP - PREVIEW_WIDTH);

  // use-effect-audit: ignore measures the popover and keeps it in the window
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const place = () => {
      const maxTop = window.innerHeight - element.offsetHeight - PREVIEW_GAP;
      element.style.top = `${Math.max(PREVIEW_GAP, Math.min(anchorRect.top, maxTop))}px`;
    };
    place();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchorRect]);

  return (
    <div
      className="pointer-events-none fixed z-50 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
      data-testid="calendar-event-preview"
      ref={ref}
      role="tooltip"
      style={{ left, top: anchorRect.top, width: PREVIEW_WIDTH }}
    >
      {children}
    </div>
  );
}

/**
 * Opens the preview once the pointer rests on the slot and closes it when the
 * pointer leaves or the operator acts on the slot (a click or a drag start).
 */
export function attachEventPreview(
  el: HTMLElement,
  timerRef: { current: number | null },
  show: (rect: DOMRect) => void,
  hide: () => void,
) {
  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };
  el.addEventListener('pointerenter', () => {
    clearTimer();
    timerRef.current = window.setTimeout(
      () => show(el.getBoundingClientRect()),
      PREVIEW_DELAY_MS,
    );
  });
  const close = () => {
    clearTimer();
    hide();
  };
  el.addEventListener('pointerleave', close);
  el.addEventListener('pointerdown', close);
}

/** The slot being previewed, its pending hover timer, and what to render for it. */
export function useEventPreview<T>(
  renderEventPreview: ((item: T) => ReactNode) | undefined,
) {
  const [anchor, setAnchor] = useState<EventPreviewAnchor<T> | null>(null);
  const timerRef = useRef<number | null>(null);
  const hide = useCallback(() => setAnchor(null), []);
  const content =
    anchor && renderEventPreview ? renderEventPreview(anchor.item) : null;

  // use-effect-audit: ignore clears the hover timer when the calendar unmounts
  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  return { anchor, content, hide, setAnchor, timerRef };
}
