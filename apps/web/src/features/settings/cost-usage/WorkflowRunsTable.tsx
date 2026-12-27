'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import type {
  ICostReportWorkflowRun,
  ICostReportWorkflowRuns,
} from '@genfeedai/contracts/interfaces/billing';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type {
  TableColumn,
  TableErrorState,
} from '@props/ui/display/table.props';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import Pagination from '@ui/navigation/pagination/Pagination';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import { formatUsageCredits } from '@/features/settings/cost-usage/usage-credits.util';
import RunStatusBadge from '@/features/workflows/components/run-inspector/RunStatusBadge';

const WIDE_COLUMN = 'hidden md:table-cell';

interface WorkflowRunsTableProps {
  error?: TableErrorState;
  isBrandShown: boolean;
  isLoading: boolean;
  onPageChange: (page: number) => void;
  page: number;
  pageSize: number;
  runs?: ICostReportWorkflowRuns;
}

/** Every run in the period: what ran, where, who started it and what it cost. */
export default function WorkflowRunsTable({
  error,
  isBrandShown,
  isLoading,
  onPageChange,
  page,
  pageSize,
  runs,
}: WorkflowRunsTableProps) {
  const translate = useTranslations('pages.costUsage');
  const translateTotal = useTranslations('ui.listTotals');
  const { brands, selectedBrand } = useBrand();
  const { orgSlug } = useOrgUrl();
  const total = runs?.total ?? 0;

  const workflowName = (run: ICostReportWorkflowRun) =>
    run.workflowLabel ?? translate('runs.unavailableWorkflow');

  /** A run page sits under a brand, so a run without one opens in this brand. */
  const runHref = (run: ICostReportWorkflowRun): string | undefined => {
    const brand =
      brands.find(({ id }) => id === run.brandId) ?? selectedBrand ?? brands[0];
    return run.canOpen && orgSlug && brand?.slug
      ? createBrandAppRoute(
          orgSlug,
          brand.slug,
          `${APP_ROUTES.AUTOMATION.RUNS}/${run.id}`,
        )
      : undefined;
  };

  const credits = (run: ICostReportWorkflowRun): string => {
    if (run.credits === null) {
      return translate(
        run.creditState === 'pending' ? 'runs.creditsPending' : 'notRecorded',
      );
    }
    const amount = formatUsageCredits(run.credits);
    return run.creditState === 'final'
      ? amount
      : translate('runs.creditsSoFar', { amount });
  };

  const starter = (run: ICostReportWorkflowRun) =>
    run.startedByName ?? translate(`runs.startedBy.${run.startedBy}`);
  const brandName = (run: ICostReportWorkflowRun) =>
    run.brandLabel ?? translate('runs.noBrand');

  // On a phone the wide columns fold under the workflow's name, and the
  // credits under the status, so nothing needs sideways scrolling.
  // The first column carries the row's link, so it is one a phone shows.
  const columns: TableColumn<ICostReportWorkflowRun>[] = [
    {
      className: 'md:min-w-44',
      header: translate('runs.headers.workflow'),
      key: 'workflowLabel',
      render: (run) => <span className="font-medium">{workflowName(run)}</span>,
      subtext: (run) => (
        <MetaLine
          as="span"
          className="md:hidden"
          items={[
            <TableDateCell key="when" value={run.createdAt} />,
            isBrandShown && brandName(run),
            starter(run),
          ]}
        />
      ),
    },
    {
      className: WIDE_COLUMN,
      header: translate('tables.headers.when'),
      key: 'createdAt',
      render: (run) => <TableDateCell value={run.createdAt} />,
    },
    ...(isBrandShown
      ? [
          {
            className: WIDE_COLUMN,
            header: translate('tables.headers.brand'),
            key: 'brandLabel',
            render: brandName,
          },
        ]
      : []),
    {
      className: WIDE_COLUMN,
      header: translate('runs.headers.startedBy'),
      key: 'startedBy',
      render: starter,
    },
    {
      header: translate('runs.headers.status'),
      key: 'status',
      render: (run) => (
        <RunStatusBadge
          isAwaitingApproval={run.isAwaitingApproval}
          status={run.status}
        />
      ),
      subtext: (run) => <span className="md:hidden">{credits(run)}</span>,
    },
    {
      className: `${WIDE_COLUMN} text-right`,
      header: translate('runs.headers.credits'),
      key: 'credits',
      render: credits,
    },
  ];

  return (
    <>
      <AppTable
        ariaLabel={translate('runs.title')}
        columns={columns}
        emptyLabel={translate('runs.empty')}
        error={error}
        getRowKey={(run) => run.id}
        getRowLink={(run) => {
          const href = runHref(run);
          return href ? { href, label: workflowName(run) } : undefined;
        }}
        isLoading={isLoading}
        isPaginated
        items={runs?.docs ?? []}
      />
      <Pagination
        currentPage={page}
        onPageChange={onPageChange}
        totalItems={total}
        totalLabel={translateTotal('runs', { count: total })}
        totalPages={Math.max(1, Math.ceil(total / pageSize))}
      />
      <Text color="muted" size="xs">
        {translate('runs.notice')}
      </Text>
    </>
  );
}
