'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import CollectionSection from '@ui/collection/CollectionSection';
import AppTable from '@ui/display/table/Table';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { PlannedRunsProps } from '@/features/automation/props/runs-page.props';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import { ScheduledNameCell } from '../scheduled/ScheduledTable';
import { formatScheduledTime } from '../scheduled/scheduled-items';
import { describeScheduledCadence } from '../scheduled/scheduled-presentation';
import { useScheduledItems } from '../scheduled/use-scheduled-items';

const MAX_PLANNED = 5;
const SCHEDULES_PATH = `${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`;

/** The next runs that schedules will start, soonest first. */
export default function PlannedRuns({ query }: PlannedRunsProps) {
  const translatePage = useTranslations('pages.automation.runsPage');
  const translate = useTranslations('pages.automation.scheduled');
  const { href } = useOrgUrl();
  const collectionScope = useCollectionScope();
  const { error, hasPartialError, isLoading, items } = useScheduledItems({
    ...toBrandListParams(collectionScope),
    isReady: isCollectionFetchReady(collectionScope),
  });
  const needle = query.trim().toLowerCase();
  // The hook lists the soonest first.
  const planned = items.filter(
    (item) =>
      item.nextRunAt !== null && item.name.toLowerCase().includes(needle),
  );

  const columns = useMemo<TableColumn<ScheduledItem>[]>(
    () => [
      {
        className: 'w-full max-w-0',
        header: translate('columns.schedule'),
        key: 'name',
        render: (item) => (
          <>
            <ScheduledNameCell item={item} />
            {/* A phone has no room for a column of its own. */}
            <p className="truncate pl-7 text-xs text-muted-foreground md:hidden">
              {formatScheduledTime(item.nextRunAt, item.timezone)}
            </p>
          </>
        ),
        sortable: false,
      },
      {
        className: 'hidden w-48 whitespace-nowrap md:table-cell',
        header: translate('columns.cadence'),
        key: 'cadence',
        render: (item) => describeScheduledCadence(item, translate),
        sortable: false,
      },
      {
        className: 'hidden w-56 whitespace-nowrap text-right md:table-cell',
        header: translate('columns.nextRun'),
        key: 'nextRunAt',
        render: (item) => formatScheduledTime(item.nextRunAt, item.timezone),
        sortable: false,
      },
    ],
    [translate],
  );

  return (
    <CollectionSection
      actions={
        <Link
          className="rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          href={href(SCHEDULES_PATH)}
        >
          {translatePage('planned.all')}
        </Link>
      }
      description={translatePage('planned.description')}
      error={error ? translatePage('notices.schedulesFailed') : undefined}
      isLoading={isLoading}
      itemCount={planned.length}
      title={translatePage('planned.title')}
    >
      {hasPartialError ? (
        <InlineMessage role="alert" tone="warning">
          {translatePage('notices.schedulesFailed')}
        </InlineMessage>
      ) : null}
      <AppTable<ScheduledItem>
        ariaLabel={translatePage('planned.title')}
        columns={columns}
        getRowKey={(item) => `${item.kind}-${item.id}`}
        getRowLink={(item) => ({
          href: href(`${SCHEDULES_PATH}&selected=${item.kind}-${item.id}`),
          label: item.name,
        })}
        isLoading={isLoading}
        items={planned.slice(0, MAX_PLANNED)}
      />
    </CollectionSection>
  );
}
