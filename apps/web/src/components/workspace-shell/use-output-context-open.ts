'use client';

import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useCallback, useState } from 'react';

/**
 * On a split page the topbar's Context icon swaps the output pane to Context
 * instead of opening a rail. A new route starts back on the output, and so
 * does a page that loses its selection, so Context does not reopen on its own
 * when the page selects something again.
 */
export function useOutputContextOpen(
  pathname: string,
  hasContextView: boolean,
): readonly [boolean, (isOpen: boolean) => void] {
  const [openPath, setOpenPath] = useState<string | null>(null);

  useResetOnChange([hasContextView], () => {
    if (!hasContextView) {
      setOpenPath(null);
    }
  });

  const setIsOpen = useCallback(
    (isOpen: boolean) => setOpenPath(isOpen ? pathname : null),
    [pathname],
  );

  return [openPath === pathname, setIsOpen];
}
