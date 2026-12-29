'use client';

import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { getWorkflowExecutionLabel } from '@genfeedai/helpers/automation/workflow-execution.helper';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import CollectionSection from '@ui/collection/CollectionSection';
import SearchField from '@ui/content/search-field/SearchField';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import Container from '@ui/layout/container/Container';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { RunsViewProps } from '@/features/automation/props/runs-page.props';
import { useWorkflowExecutions } from '@/hooks/data/workflow-executions/use-workflow-executions';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import PlannedRuns from './PlannedRuns';
import RunHistoryList from './RunHistoryList';

// Run and credits are derived from the workflow and its accounting, which the
// API cannot order by.
const RUN_SORT_KEYS = ['status', 'durationMs', 'createdAt'];

/** The Runs list: what is planned, what runs now and what happened. */
export default function MissionControl({ controls }: RunsViewProps) {
  const translatePage = useTranslations('pages.automation.runsPage');
  const translate = useTranslations('pages.automation.workflowExecutions');
  const collectionScope = useCollectionScope();
  const isReady = isCollectionFetchReady(collectionScope);
  const brandParams = toBrandListParams(collectionScope);
  const [searchQuery, setSearchQuery] = useState('');
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: RUN_SORT_KEYS,
  });
  const { executions, pageTotals, isLoading, isError, isRefreshing, refresh } =
    useWorkflowExecutions(
      {
        ...brandParams,
        limit: ITEMS_PER_PAGE,
        page: currentPage,
        sort: sort ?? 'createdAt: -1',
      },
      { enabled: isReady },
    );

  const filteredExecutions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return executions;
    return executions.filter((execution) => {
      const label = getWorkflowExecutionLabel(execution);
      return label.toLowerCase().includes(query);
    });
  }, [executions, searchQuery]);

  return (
    <Container
      label={translatePage('title')}
      titleVisibility="sr-only"
      leading={
        <SearchField
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={translate('searchPlaceholder')}
          value={searchQuery}
        />
      }
      refresh={<ButtonRefresh onClick={refresh} isRefreshing={isRefreshing} />}
      right={controls}
    >
      <div className="flex flex-col gap-6">
        <PlannedRuns query={searchQuery} />
        {isError && executions.length > 0 ? (
          <ErrorFallback
            compact
            title={translate('refreshFailed')}
            resetErrorBoundary={refresh}
          />
        ) : null}
        {isError && executions.length === 0 ? (
          <ErrorFallback
            title={translate('loadFailed')}
            resetErrorBoundary={() => refresh()}
          />
        ) : (
          <CollectionSection
            description={translatePage('runs.description')}
            title={translatePage('runs.title')}
          >
            <RunHistoryList
              executions={filteredExecutions}
              pageTotals={pageTotals}
              isGrouped={sort === undefined}
              isLoading={isLoading}
              isPaginated
              onClearFilter={searchQuery ? () => setSearchQuery('') : undefined}
              onSortChange={onSortChange}
              sortDirection={sortDirection}
              sortKey={sortKey}
            />
          </CollectionSection>
        )}
      </div>
    </Container>
  );
}
