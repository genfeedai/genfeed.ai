'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The record a right panel shows lives in the URL as `?selected=<id>`, like a
 * table's open row, so a refresh, Back or a shared link reopens the panel.
 * Native `replaceState` keeps the Next.js router's search params in sync
 * without a navigation or a scroll.
 */
const SELECTED_ID_PARAM = 'selected';

export function readSelectedIdParam(param = SELECTED_ID_PARAM): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const id = new URLSearchParams(window.location.search).get(param);
  return id && id.length > 0 ? id : null;
}

export function writeSelectedIdParam(
  id: string | null,
  param = SELECTED_ID_PARAM,
): void {
  if (typeof window === 'undefined') {
    return;
  }
  const url = new URL(window.location.href);
  if ((url.searchParams.get(param) ?? null) === id) {
    return;
  }
  if (id === null) {
    url.searchParams.delete(param);
  } else {
    url.searchParams.set(param, id);
  }
  window.history.replaceState(
    window.history.state,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
}

/**
 * State for the id a right panel shows, kept in the URL. It starts empty so
 * the server and the first client render agree, then restores the id from the
 * address once mounted.
 */
export function useSelectedIdParam(
  param = SELECTED_ID_PARAM,
): readonly [string | null, (id: string | null) => void] {
  const [selectedId, setSelectedIdState] = useState<string | null>(null);

  // use-effect-audit: ignore restores the panel's record from the address once on mount
  useEffect(() => {
    setSelectedIdState(readSelectedIdParam(param));
  }, [param]);

  const setSelectedId = useCallback(
    (id: string | null) => {
      setSelectedIdState(id);
      writeSelectedIdParam(id, param);
    },
    [param],
  );

  return [selectedId, setSelectedId] as const;
}

interface UrlSelectionOptions {
  /** Ids the page has loaded so far; the restored id waits until it is among them. */
  readonly ids: readonly string[];
  /** Opens the record in the panel; called once, for the id the address named. */
  readonly onRestore: (id: string) => void;
  readonly param?: string;
  /** The id the panel shows now, whoever selected it. */
  readonly selectedId: string | null;
}

/**
 * For a panel whose selection lives elsewhere (a store, a reducer): keeps that
 * selection in the URL and reopens it once the page has loaded the record.
 * Nothing is written while the address's id waits for its record, so loading
 * never wipes the link; the first selection the person makes replaces it.
 */
export function useUrlSelection({
  ids,
  onRestore,
  param = SELECTED_ID_PARAM,
  selectedId,
}: UrlSelectionOptions): void {
  const [initialId] = useState(() => readSelectedIdParam(param));
  const pendingIdRef = useRef(initialId);

  // use-effect-audit: ignore reopens the record the address names once the page has loaded it
  useEffect(() => {
    const pendingId = pendingIdRef.current;
    if (pendingId === null || !ids.includes(pendingId)) {
      return;
    }
    pendingIdRef.current = null;
    onRestore(pendingId);
  }, [ids, onRestore]);

  // use-effect-audit: ignore mirrors the panel's selection into the address
  useEffect(() => {
    if (selectedId !== null) {
      pendingIdRef.current = null;
      writeSelectedIdParam(selectedId, param);
      return;
    }
    if (pendingIdRef.current === null) {
      writeSelectedIdParam(null, param);
    }
  }, [param, selectedId]);
}
