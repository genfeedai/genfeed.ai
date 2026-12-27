'use client';

import type { ICostReportEntry } from '@genfeedai/contracts/interfaces/billing';
import type { TableColumn } from '@props/ui/display/table.props';
import { useQuery } from '@tanstack/react-query';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import UsagePageLayout from '@/features/settings/cost-usage/UsagePageLayout';
import { formatUsageCredits } from '@/features/settings/cost-usage/usage-credits.util';
import { usageModelLabel } from '@/features/settings/cost-usage/usage-report.util';
import {
  USAGE_PAGE_SIZE,
  type UsagePageProps,
  useUsageListPage,
  useUsageReport,
} from '@/features/settings/cost-usage/use-usage-report';

export default function UsageGenerationsPage({
  lockedBrandId,
}: UsagePageProps): ReactElement {
  const translate = useTranslations('pages.costUsage');
  const translateTotal = useTranslations('ui.listTotals');
  const { canLoad, getCostsService, organizationId, query, scope } =
    useUsageReport({ lockedBrandId });
  const { page, range, setPage } = useUsageListPage(scope);
  const entries = useQuery({
    enabled: canLoad,
    queryKey: ['settings-cost-entries', organizationId, query, page],
    queryFn: async () =>
      (await getCostsService()).getEntriesPage({ ...query, ...range }),
  });
  const refresh = () => void entries.refetch();
  const total = entries.data?.total ?? 0;
  const columns: TableColumn<ICostReportEntry>[] = [
    {
      header: translate('tables.headers.when'),
      key: 'createdAt',
      render: (row) => <TableDateCell value={row.createdAt} />,
    },
    {
      header: translate('tables.headers.type'),
      key: 'entryType',
      render: (row) => translate(`entryTypes.${row.entryType}`),
    },
    ...(lockedBrandId
      ? []
      : [{ header: translate('tables.headers.brand'), key: 'brandLabel' }]),
    {
      header: translate('tables.headers.model'),
      key: 'model',
      render: (row) => usageModelLabel(row.model),
    },
    {
      header: translate('tables.headers.creditsUsed'),
      key: 'creditsUsed',
      render: (row) =>
        row.entryType === 'credit' || row.creditsUsed !== 0
          ? formatUsageCredits(row.creditsUsed)
          : translate('notRecorded'),
    },
  ];

  return (
    <UsagePageLayout
      csv={{
        filename: 'generation-credits.csv',
        isDisabled: !canLoad,
        load: async () => (await getCostsService()).exportUsageCsv(query),
      }}
      isRefreshing={entries.isFetching}
      lockedBrandId={lockedBrandId}
      onRefresh={refresh}
      title={translate('titles.generations')}
    >
      <AppTable
        columns={columns}
        emptyLabel={translate('tables.emptyLabel')}
        error={
          entries.error
            ? { onRetry: refresh, title: translate('errors.loadTitle') }
            : undefined
        }
        getRowKey={(row) => `${row.entryType}:${row.id}`}
        isLoading={entries.isLoading}
        items={entries.data?.docs ?? []}
        label={translate('tables.ledger.label')}
      />
      <Pagination
        currentPage={page}
        onPageChange={setPage}
        totalItems={total}
        totalLabel={translateTotal('entries', { count: total })}
        totalPages={Math.max(1, Math.ceil(total / USAGE_PAGE_SIZE))}
      />
      <Text color="muted" size="xs">
        {translate('tables.ledger.creditNotice')}
      </Text>
    </UsagePageLayout>
  );
}
