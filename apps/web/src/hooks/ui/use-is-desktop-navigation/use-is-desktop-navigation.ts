'use client';

import { useSyncExternalStore } from 'react';

/** Tailwind `md`: the width where the inline sidebar replaces the drawer. */
export const DESKTOP_NAVIGATION_QUERY = '(min-width: 48rem)';

function subscribeDesktopNavigation(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia(DESKTOP_NAVIGATION_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getIsDesktopNavigation(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia(DESKTOP_NAVIGATION_QUERY).matches
    : true;
}

/** Server render assumes the desktop layout; phones correct it on hydration. */
function getServerIsDesktopNavigation(): boolean {
  return true;
}

/** Whether the window is wide enough for the inline sidebar. */
export function useIsDesktopNavigation(): boolean {
  return useSyncExternalStore(
    subscribeDesktopNavigation,
    getIsDesktopNavigation,
    getServerIsDesktopNavigation,
  );
}
