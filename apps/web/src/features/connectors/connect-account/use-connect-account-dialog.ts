'use client';

import { CONNECT_ACCOUNT_DIALOG_PARAM } from '@genfeedai/contracts/constants';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

export interface ConnectAccountDialogState {
  isOpen: boolean;
  close: () => void;
}

/**
 * The Connect account dialog opened alone, over the page the person is on,
 * from a card that asks for exactly that (`?connect-account=1`). It is not the
 * Connectors modal: no menu, no other section.
 */
export function useConnectAccountDialog(): ConnectAccountDialogState {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isOpen = searchParams.has(CONNECT_ACCOUNT_DIALOG_PARAM);
  const searchString = searchParams.toString();

  const close = useCallback(() => {
    const params = new URLSearchParams(searchString);
    params.delete(CONNECT_ACCOUNT_DIALOG_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }, [pathname, router, searchString]);

  return useMemo(() => ({ close, isOpen }), [close, isOpen]);
}
