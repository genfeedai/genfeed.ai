import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';

/**
 * Refreshes a screen each time the user returns to it. Tabs stay mounted, so
 * without this a screen keeps showing what it loaded first. The first focus is
 * skipped because the screen loads its own data on mount.
 */
export function useRefreshOnFocus(refresh: () => void): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const hasFocusedRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedRef.current) {
        hasFocusedRef.current = true;
        return;
      }
      refreshRef.current();
    }, []),
  );
}
