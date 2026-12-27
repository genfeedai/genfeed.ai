'use client';

import {
  CONNECTORS_MODAL_PARAM,
  SETTINGS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

/** The parameters a settings page keeps its own selection in. */
const PAGE_SELECTION_PARAMS = ['receiptId', 'revision'];

/**
 * The page the URL points at: the same page and query, with `?settings=` set
 * to `pageId`, or removed. One modal at a time, so Connectors closes. A page's
 * selection belongs to that page, so the previous one's is dropped and
 * `selection` is what the next page opens with.
 */
export function buildSettingsModalHref(
  pathname: string,
  searchString: string,
  pageId: string | null,
  selection?: URLSearchParams,
): string {
  const params = new URLSearchParams(searchString);
  for (const param of PAGE_SELECTION_PARAMS) {
    params.delete(param);
  }
  for (const [key, value] of selection ?? []) {
    params.set(key, value);
  }
  if (pageId) {
    params.delete(CONNECTORS_MODAL_PARAM);
    params.set(SETTINGS_MODAL_PARAM, pageId);
  } else {
    params.delete(SETTINGS_MODAL_PARAM);
  }
  const query = params.toString();

  return query ? `${pathname}?${query}` : pathname;
}

export interface SettingsModalState {
  /** The requested page id (`organization/general`), or `null` while closed. */
  pageId: string | null;
  /** Open on a page from anywhere. A new history entry, so Back closes it. */
  open: (pageId: string) => void;
  /** Switch page inside the open modal without adding history entries. */
  select: (pageId: string) => void;
  close: () => void;
}

/**
 * The Settings modal lives in the URL query (`?settings=organization/general`)
 * like Connectors: it opens over whichever page the person is on and the page
 * underneath keeps its place and its state.
 */
export function useSettingsModal(): SettingsModalState {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const pageId = searchParams.get(SETTINGS_MODAL_PARAM) || null;
  const searchString = searchParams.toString();

  const navigate = useCallback(
    (next: string | null, mode: 'push' | 'replace') => {
      const target = buildSettingsModalHref(pathname, searchString, next);
      if (mode === 'push') {
        router.push(target, { scroll: false });
      } else {
        router.replace(target, { scroll: false });
      }
    },
    [pathname, router, searchString],
  );

  const open = useCallback(
    (next: string) => navigate(next, 'push'),
    [navigate],
  );
  const select = useCallback(
    (next: string) => navigate(next, 'replace'),
    [navigate],
  );
  const close = useCallback(() => navigate(null, 'replace'), [navigate]);

  return useMemo(
    () => ({ close, open, pageId, select }),
    [close, open, pageId, select],
  );
}
