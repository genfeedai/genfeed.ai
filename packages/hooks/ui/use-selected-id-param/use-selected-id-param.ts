'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * The record a right panel shows lives in the URL as `?selected=<id>`, like a
 * table's open row, so a refresh, Back or a shared link reopens the panel.
 * Native `replaceState` keeps the Next.js router's search params in sync
 * without a navigation or a scroll.
 */
const SELECTED_ID_PARAM = 'selected';

const listeners = new Set<() => void>();

export function readSelectedIdParam(param = SELECTED_ID_PARAM): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const id = new URLSearchParams(window.location.search).get(param);
  return id && id.length > 0 ? id : null;
}

/**
 * Rewrites the address's search params in place: no navigation, no server
 * round trip, no scroll. The Next.js router still sees the new params.
 */
export function replaceSearchParams(
  update: (params: URLSearchParams) => void,
): void {
  if (typeof window === 'undefined') {
    return;
  }
  const url = new URL(window.location.href);
  const before = url.search;
  update(url.searchParams);
  if (url.search === before) {
    return;
  }
  window.history.replaceState(
    window.history.state,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
  for (const listener of listeners) {
    listener();
  }
}

export function writeSelectedIdParam(
  id: string | null,
  param = SELECTED_ID_PARAM,
): void {
  replaceSearchParams((params) => {
    if (id === null) {
      params.delete(param);
    } else {
      params.set(param, id);
    }
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

/**
 * The id a right panel shows, read from the URL. The server and the first
 * client render see no id, then the address's id appears once hydrated, so
 * there is no mismatch. Back and Forward update it too.
 */
export function useSelectedIdParam(
  param = SELECTED_ID_PARAM,
): readonly [string | null, (id: string | null) => void] {
  const selectedId = useSyncExternalStore(
    subscribe,
    () => readSelectedIdParam(param),
    () => null,
  );
  const setSelectedId = useCallback(
    (id: string | null) => writeSelectedIdParam(id, param),
    [param],
  );

  return [selectedId, setSelectedId] as const;
}
