'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import UsagePageLayout from '@/features/settings/cost-usage/UsagePageLayout';
import {
  USAGE_PAGE_SIZE,
  type UsagePageProps,
  useUsageListPage,
  useUsageReport,
} from '@/features/settings/cost-usage/use-usage-report';
import WorkflowRunsTable from '@/features/settings/cost-usage/WorkflowRunsTable';

export default function WorkflowRunsPage({
  lockedBrandId,
}: UsagePageProps): ReactElement {
  const translate = useTranslations('pages.costUsage');
  const { canLoad, getCostsService, organizationId, query, scope } =
    useUsageReport({ lockedBrandId });
  const { page, range, setPage } = useUsageListPage(scope);
  const runs = useQuery({
    enabled: canLoad,
    queryKey: ['settings-workflow-runs', organizationId, query, page],
    queryFn: async () =>
      (await getCostsService()).getWorkflowRunsPage({ ...query, ...range }),
  });
  const refresh = () => void runs.refetch();

  return (
    <UsagePageLayout
      csv={{
        filename: 'workflow-runs.csv',
        isDisabled: !canLoad,
        load: async () =>
          (await getCostsService()).exportWorkflowRunsCsv(query),
      }}
      isRefreshing={runs.isFetching}
      lockedBrandId={lockedBrandId}
      onRefresh={refresh}
      title={translate('runs.title')}
    >
      <WorkflowRunsTable
        error={
          runs.error
            ? { onRetry: refresh, title: translate('errors.loadTitle') }
            : undefined
        }
        isBrandShown={!lockedBrandId}
        isLoading={runs.isLoading}
        onPageChange={setPage}
        page={page}
        pageSize={USAGE_PAGE_SIZE}
        runs={runs.data}
      />
    </UsagePageLayout>
  );
}
