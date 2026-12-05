'use client';

import { useCallback, useState } from 'react';

/**
 * The element's current `offsetHeight`, kept up to date with a
 * ResizeObserver. Attach `ref` to the element; the height is null until the
 * first measurement, and always null where ResizeObserver does not exist.
 * The observer lives in the callback ref, so no effect is needed.
 */
export function useElementHeight() {
  const [height, setHeight] = useState<number | null>(null);

  const ref = useCallback((element: HTMLElement | null) => {
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { height, ref };
}
