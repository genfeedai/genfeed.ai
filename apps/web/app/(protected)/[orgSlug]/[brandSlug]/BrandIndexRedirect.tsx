'use client';

import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { useHomeApp } from '@/components/shell/use-home-app';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import { appendSearchParamsToHref } from '@/lib/navigation/operator-shell';
import { readRouteParam } from '@/lib/route-params';

/**
 * Bare `/:org/:brand` is not a product surface. It lands on the member's home
 * app (Agent by default, falling back to Workspace when Agent is unavailable).
 * The redirect runs on the client, so the page is part of the prerendered route
 * shell and a click on the bare address paints at once; a server redirect has
 * no shell to prepare and waits on the server for every click. The proxy sends
 * `/` and a signed-in `/login` here too.
 */
export default function BrandIndexRedirect() {
  const params = useRouteParams<{
    brandSlug?: string | string[];
    orgSlug?: string | string[];
  }>();
  const { replace } = useRouter();
  const search = useSearchParams()?.toString() ?? '';
  const { isResolved, resolveHref } = useHomeApp();
  const brandSlug = readRouteParam(params.brandSlug);
  const orgSlug = readRouteParam(params.orgSlug);

  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (!orgSlug || !brandSlug || !isResolved) {
      return;
    }

    // Task and checkout hand-offs arrive at the root as query params. Thread
    // and overlay state is dropped, as the root resolver does.
    const params = new URLSearchParams(search);
    params.delete('overlay');
    params.delete('overlayRef');
    params.delete('thread');
    replace(appendSearchParamsToHref(resolveHref(orgSlug, brandSlug), params));
  }, [brandSlug, isResolved, orgSlug, replace, resolveHref, search]);

  return <WorkspacePagePending />;
}
