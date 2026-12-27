'use client';

import { SETTINGS_MODAL_PARAM } from '@genfeedai/contracts/constants';
import { buildSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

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
 * The Settings modal lives in the URL query (`?settings=organization/general`):
 * it opens over whichever page the person is on and the page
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
