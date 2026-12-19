'use client';

import { CONTEXT_SIDEBAR_COMPACT_QUERY } from '@contexts/ui/context-sidebar-context';
import { useSyncExternalStore } from 'react';

/** Tailwind's `xl`, where `AgentOutputLayout` starts showing both panes. */
const SINGLE_PANE_QUERY = '(max-width: 1279px)';

function canMatchMedia(): boolean {
  return (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  );
}

function createViewportHook(mediaQuery: string): () => boolean {
  const subscribe = (onChange: () => void): (() => void) => {
    if (!canMatchMedia()) {
      return () => undefined;
    }
    const query = window.matchMedia(mediaQuery);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  };
  const getSnapshot = (): boolean =>
    canMatchMedia() && window.matchMedia(mediaQuery).matches;

  return () => useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/** Below `md` (phones), where shell side panels render as drawers. */
export const useIsCompactViewport = createViewportHook(
  CONTEXT_SIDEBAR_COMPACT_QUERY,
);

/** Below `xl`, where the conversation and its output take turns. */
export const useIsSinglePaneViewport = createViewportHook(SINGLE_PANE_QUERY);
