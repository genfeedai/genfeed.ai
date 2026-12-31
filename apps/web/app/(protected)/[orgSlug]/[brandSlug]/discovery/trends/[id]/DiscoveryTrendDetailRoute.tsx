'use client';

import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import TrendDetail from '@/features/trends/detail/trend-detail';
import { readRouteParam } from '@/lib/route-params';

export default function DiscoveryTrendDetailRoute() {
  const params = useRouteParams<{ id: string }>();
  const id = readRouteParam(params.id);

  // The prerendered shell has no id yet: ask for nothing until it is known.
  if (!id) {
    return <WorkspacePagePending />;
  }

  return <TrendDetail trendId={id} />;
}
