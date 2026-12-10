'use client';

import { CONNECTORS_AGENT_PARAM } from '@app/(protected)/[orgSlug]/~/connectors/agents/connectors-agent.constants';
import {
  APP_ROUTES,
  CONNECTORS_MODAL_PARAM,
  type ConnectorsModalSection,
  isConnectorsModalSection,
  SETTINGS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

/**
 * A link that opens the Connectors modal on `section` over the page the person
 * is on: the same page and query, with `?connectors=` set. A section's own
 * parameters belong to that section, so the previous one's are dropped.
 */
function buildConnectorsModalHref(
  pathname: string,
  searchString: string,
  section: ConnectorsModalSection | null,
): string {
  const params = new URLSearchParams(searchString);
  params.delete(CONNECTORS_AGENT_PARAM);
  // One modal at a time: opening Connectors closes Settings.
  if (section) {
    params.delete(SETTINGS_MODAL_PARAM);
    params.set(CONNECTORS_MODAL_PARAM, section);
  } else {
    params.delete(CONNECTORS_MODAL_PARAM);
  }
  const query = params.toString();

  return query ? `${pathname}?${query}` : pathname;
}

/**
 * Hrefs that open the Connectors modal over the current page, for `<Link>`s.
 * Socials is a brand's own accounts: with no brand in scope the link goes to
 * the organization's brands hub, where one is picked first.
 */
export function useConnectorsModalHref(): (
  section: ConnectorsModalSection,
) => string {
  const pathname = usePathname();
  // Null outside the app router (a static shell, a test): no query to keep.
  const searchString = useSearchParams()?.toString() ?? '';
  const { brandSlug, orgHref } = useOrgUrl();
  const hasBrandScope = Boolean(brandSlug);
  const brandsHubHref = orgHref(APP_ROUTES.SETTINGS.BRANDS);

  return useCallback(
    (section: ConnectorsModalSection) =>
      section === 'socials' && !hasBrandScope
        ? brandsHubHref
        : buildConnectorsModalHref(pathname, searchString, section),
    [brandsHubHref, hasBrandScope, pathname, searchString],
  );
}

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
      const target = buildConnectorsModalHref(pathname, searchString, next);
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
