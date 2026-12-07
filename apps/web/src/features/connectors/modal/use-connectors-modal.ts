'use client';

import { CONNECTORS_AGENT_PARAM } from '@app/(protected)/[orgSlug]/~/connectors/agents/connectors-agent.constants';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import {
  CONNECTORS_MODAL_PARAM,
  type ConnectorsModalSection,
  isConnectorsModalSection,
} from './connectors-modal.constants';

export interface ConnectorsModalState {
  /** The open section, or `null` while the modal is closed. */
  section: ConnectorsModalSection | null;
  /** Open on a section from anywhere. A new history entry, so Back closes the modal. */
  open: (section: ConnectorsModalSection) => void;
  /** Switch section inside the open modal without adding history entries. */
  select: (section: ConnectorsModalSection) => void;
  close: () => void;
}

/**
 * The Connectors modal lives in the URL query (`?connectors=socials`), not in
 * a route of its own, so it opens over whichever page the person is on, a link
 * can open it, and the page underneath keeps its place and its state.
 */
export function useConnectorsModal(): ConnectorsModalState {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requested = searchParams.get(CONNECTORS_MODAL_PARAM);
  const section = isConnectorsModalSection(requested) ? requested : null;
  const searchString = searchParams.toString();

  const navigate = useCallback(
    (next: ConnectorsModalSection | null, mode: 'push' | 'replace') => {
      const params = new URLSearchParams(searchString);
      // A section's own parameters belong to that section, not to the next one.
      params.delete(CONNECTORS_AGENT_PARAM);
      if (next) {
        params.set(CONNECTORS_MODAL_PARAM, next);
      } else {
        params.delete(CONNECTORS_MODAL_PARAM);
      }
      const query = params.toString();
      const target = query ? `${pathname}?${query}` : pathname;
      if (mode === 'push') {
        router.push(target, { scroll: false });
      } else {
        router.replace(target, { scroll: false });
      }
    },
    [pathname, router, searchString],
  );

  const open = useCallback(
    (next: ConnectorsModalSection) => navigate(next, 'push'),
    [navigate],
  );
  const select = useCallback(
    (next: ConnectorsModalSection) => navigate(next, 'replace'),
    [navigate],
  );
  const close = useCallback(() => navigate(null, 'replace'), [navigate]);

  return useMemo(
    () => ({ close, open, section, select }),
    [close, open, section, select],
  );
}
