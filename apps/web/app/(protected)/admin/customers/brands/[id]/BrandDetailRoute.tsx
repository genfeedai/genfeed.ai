'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import type { AnalyticsDetailPageProps } from '@/features/admin/props/analytics.props';
import AnalyticsBrandOverview from '@/features/analytics/brand-overview/analytics-brand-overview';
import { readRouteParam } from '@/lib/route-params';

export default function BrandDetailRoute() {
  const params = useRouteParams<Awaited<AnalyticsDetailPageProps['params']>>();
  const id = readRouteParam(params.id);

  // The prerendered shell has no id yet: ask for nothing until it is known.
  if (!id) {
    return <WorkspacePagePending />;
  }

  return (
    <AnalyticsBrandOverview
      brandId={id}
      basePath={APP_ROUTES.ADMIN.CUSTOMERS.ROOT}
    />
  );
}
