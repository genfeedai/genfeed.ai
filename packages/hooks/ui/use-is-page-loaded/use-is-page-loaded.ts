import { useSyncExternalStore } from 'react';

function subscribeToLoad(onChange: () => void): () => void {
  window.addEventListener('load', onChange);

  return () => {
    window.removeEventListener('load', onChange);
  };
}

/**
 * Whether the page and the code in its HTML have arrived. False on the server.
 * For large pictures that would otherwise compete with that code on a slow
 * connection and hold up the page's first use.
 */
export function useIsPageLoaded(): boolean {
  return useSyncExternalStore(
    subscribeToLoad,
    () => document.readyState === 'complete',
    () => false,
  );
}
