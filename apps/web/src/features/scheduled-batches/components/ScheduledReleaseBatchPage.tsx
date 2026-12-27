'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { Newspaper, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useBatchDayLabel } from '../hooks/use-batch-day-label';
import { useScheduledReleaseBatchReview } from '../hooks/use-scheduled-release-batch-review';
import { groupBatchPostsByDay } from '../scheduled-release-batch.helpers';
import ScheduledReleaseBatchReview from './ScheduledReleaseBatchReview';

/**
 * `/publishing/batches/<approval>`: the full read of a batch that was too big
 * for the chat card, with its one approval (#10134).
 */
export default function ScheduledReleaseBatchPage({
  approvalId,
}: {
  approvalId: string;
}) {
  const translate = useTranslations('pages.publishing.batch');
  const batch = useScheduledReleaseBatchReview(approvalId);
  const dayLabel = useBatchDayLabel();
  const [dayKey, setDayKey] = useState('all');
  const posts = batch.review?.posts;
  useRegisterBreadcrumbLeaf(
    approvalId,
    posts?.[0]?.title?.trim() || posts?.[0]?.text,
  );
  const days = useMemo(() => groupBatchPostsByDay(posts ?? []), [posts]);

  return (
    <Container
      icon={Newspaper}
      label={translate('pageTitle')}
      moduleChrome
      right={
        days.length > 1 ? (
          <SubbarControls
            filters={
              <FilterMenu
                facets={[
                  {
                    defaultValue: 'all',
                    key: 'day',
                    label: translate('dayFilter'),
                    onChange: setDayKey,
                    options: [
                      {
                        label: translate('dayAll', {
                          count: posts?.length ?? 0,
                        }),
                        value: 'all',
                      },
                      ...days.map((day) => ({
                        count: day.posts.length,
                        label: dayLabel(day.key, day.posts),
                        value: day.key,
                      })),
                    ],
                    selection: 'single',
                    value: dayKey,
                  },
                ]}
                onClear={() => setDayKey('all')}
              />
            }
          />
        ) : undefined
      }
      refresh={
        <ButtonRefresh
          isRefreshing={batch.isLoading}
          onClick={() => {
            void batch.refresh();
          }}
        />
      }
      titleVisibility="sr-only"
    >
      {batch.error ? (
        <EmptyState
          className="mx-auto max-w-xl"
          icon={TriangleAlert}
          surface="card"
          title={translate('loadFailed')}
        />
      ) : batch.review ? (
        <ScheduledReleaseBatchReview
          batch={batch}
          dayKey={dayKey}
          review={batch.review}
        />
      ) : batch.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <EmptyState
          className="mx-auto max-w-xl"
          icon={TriangleAlert}
          surface="card"
          title={translate('loadFailed')}
        />
      )}
    </Container>
  );
}
