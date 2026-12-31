'use client';

import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import AnalyticsPlatformDetail from '@/features/analytics/platform-detail/analytics-platform-detail';
import { readRouteParam } from '@/lib/route-params';

export default function AdminAnalyticsBrandPlatformDetailRoute() {
  const params = useRouteParams<{ id: string; platform: string }>();
  const id = readRouteParam(params.id);
  const platform = readRouteParam(params.platform);

  // The prerendered shell has no id yet: ask for nothing until it is known.
  if (!id || !platform) {
    return <WorkspacePagePending />;
  }

  return <AnalyticsPlatformDetail brandId={id} platform={platform} />;
}
