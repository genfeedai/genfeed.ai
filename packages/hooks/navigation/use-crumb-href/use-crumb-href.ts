'use client';

import { APP_ROUTE_PREFIXES, APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useCallback } from 'react';

/**
 * Builds the link of a breadcrumb segment. Admin pages live outside any
 * organization or brand; every other page keeps the scope of the open one.
 */
export function useCrumbHref(): (path: string) => string {
  const { href } = useOrgUrl();

  return useCallback(
    (path: string) =>
      path === APP_ROUTES.ADMIN.ROOT ||
      path.startsWith(`${APP_ROUTE_PREFIXES.ADMIN}/`)
        ? path
        : href(path),
    [href],
  );
}
