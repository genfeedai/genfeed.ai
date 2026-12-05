'use client';

import { createContext, useCallback, useContext, useRef } from 'react';

type RegisterPinnedKey = (key: string) => () => void;

export const MasonryPinContext = createContext<RegisterPinnedKey | null>(null);

/**
 * Pins a masonry tile in its enclosing virtualized `<Masonry>` while mounted
 * (e.g. while an async action or confirmation popover is active), so scrolling
 * away never unmounts the tile before its action settles. Works in React 18+19
 * with zero `useEffect` calls.
 */
export function MasonryTilePin({ id }: { id: string }): React.ReactElement {
  const registerPinnedKey = useContext(MasonryPinContext);
  const cleanupRef = useRef<(() => void) | null>(null);

  const ref = useCallback(
    (node: HTMLSpanElement | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      if (!node || !registerPinnedKey) {
        return undefined;
      }
      const release = registerPinnedKey(id);
      let released = false;
      const cleanup = () => {
        if (released) {
          return;
        }
        released = true;
        if (cleanupRef.current === cleanup) {
          cleanupRef.current = null;
        }
        release();
      };
      cleanupRef.current = cleanup;
      return cleanup;
    },
    [id, registerPinnedKey],
  );

  return <span ref={ref} aria-hidden="true" hidden />;
}
