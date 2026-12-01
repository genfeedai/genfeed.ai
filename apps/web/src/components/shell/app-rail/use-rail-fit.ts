import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * The height, in pixels, of the box `ref` points at, kept current as it
 * resizes. Null until measured, and in an environment without layout.
 */
export function useElementHeight(
  ref: RefObject<HTMLElement | null>,
  isEnabled = true,
): number | null {
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!isEnabled || !element || typeof ResizeObserver === 'undefined') {
      return;
    }
    const measure = () => setHeight(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isEnabled, ref]);

  return height;
}
