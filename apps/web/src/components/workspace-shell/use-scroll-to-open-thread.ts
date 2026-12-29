import { type RefCallback, useCallback, useRef } from 'react';

const PERSON_SCROLL_EVENTS = ['wheel', 'pointerdown', 'keydown'] as const;

/**
 * Brings the open thread's row into view once per opened thread. A row that is
 * already visible does not move the list, and neither does a row that arrives
 * after the person started using the list.
 *
 * @param openThreadId The conversation the page shows, or null.
 * @param isRowListed Whether the list has that conversation yet.
 * @returns The ref for the scrolling container. React attaches it again when
 * the open thread changes or its row arrives, once the rows are in the page.
 */
export function useScrollToOpenThread(
  openThreadId: string | null,
  isRowListed: boolean,
): RefCallback<HTMLDivElement> {
  const handledIdRef = useRef<string | null>(null);

  return useCallback(
    (container: HTMLDivElement) => {
      if (!openThreadId) {
        handledIdRef.current = null;
        return;
      }
      if (handledIdRef.current === openThreadId) return;
      // Another thread is open now, so a return to the last one scrolls again.
      handledIdRef.current = null;

      const markHandled = () => {
        handledIdRef.current = openThreadId;
      };

      if (isRowListed) {
        const row = container
          .querySelector('li [aria-current="page"]')
          ?.closest('li');
        if (!row) return;
        markHandled();
        // Only this list scrolls: `scrollIntoView` would move the page as well.
        const view = container.getBoundingClientRect();
        const bounds = row.getBoundingClientRect();
        // The fades set a scroll padding; a row stops clear of both.
        const { scrollPaddingBottom, scrollPaddingTop } =
          getComputedStyle(container);
        const viewTop = view.top + (Number.parseFloat(scrollPaddingTop) || 0);
        const viewBottom =
          view.bottom - (Number.parseFloat(scrollPaddingBottom) || 0);
        if (bounds.top < viewTop) {
          container.scrollTop -= viewTop - bounds.top;
        } else if (bounds.bottom > viewBottom) {
          container.scrollTop += bounds.bottom - viewBottom;
        }
        return;
      }

      for (const type of PERSON_SCROLL_EVENTS) {
        container.addEventListener(type, markHandled, { passive: true });
      }
      return () => {
        for (const type of PERSON_SCROLL_EVENTS) {
          container.removeEventListener(type, markHandled);
        }
      };
    },
    [isRowListed, openThreadId],
  );
}
