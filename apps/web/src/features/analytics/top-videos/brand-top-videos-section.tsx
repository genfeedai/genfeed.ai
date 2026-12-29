'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { ITrendVideo } from '@genfeedai/contracts/interfaces';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Table from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { Text } from '@ui/typography/text';
import { Repeat2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import HookRemixModal from '@/features/trends/list/components/HookRemixModal';
import { useClientPagination } from '@/hooks/data/pagination/use-client-pagination/use-client-pagination';

import { useBrandTopVideos } from './use-brand-top-videos';

const PAGE_SIZE = 10;

/**
 * The brand's own recent videos ranked by evaluated score, with the persuasion
 * signal that explains why each one worked.
 */
export default function BrandTopVideosSection() {
  const translate = useTranslations('ui.analyticsTrends');
  const metricLabels = useTranslations('pages.analytics.postCard');
  const quickActions = useTranslations('ui.quickActions');
  const translateCommon = useTranslations('common.errors');
  const translateTopVideos = useTranslations('pages.analytics.topVideos');
  const translateTotal = useTranslations('ui.listTotals');
  const {
    hasReadError,
    isBrandReady,
    isLoading,
    isUsingCachedVideos,
    retryRead,
    timeframe,
    videos,
  } = useBrandTopVideos();
  const [remixVideo, setRemixVideo] = useState<ITrendVideo | null>(null);

  const rankedVideos = useMemo(
    () => videos.toSorted((a, b) => b.viralScore - a.viralScore),
    [videos],
  );

  const { currentPage, goToPage, pageItems, totalPages } = useClientPagination(
    rankedVideos,
    { pageSize: PAGE_SIZE, resetKey: timeframe },
  );

  if (!isBrandReady && !isLoading) {
    return null;
  }

  return (
    <div className="space-y-4">
      {hasReadError && (
        <Alert variant={isUsingCachedVideos ? 'warning' : 'destructive'}>
          <AlertDescription>
            {isUsingCachedVideos
              ? translate('cachedEvaluationWarning')
              : translateCommon('loadFailed')}
          </AlertDescription>
          <AlertActions>
            <Button
              label={translate('retryEvaluationRead')}
              onClick={() => {
                void retryRead();
              }}
              variant={ButtonVariant.SECONDARY}
            />
          </AlertActions>
        </Alert>
      )}

      <Table<ITrendVideo>
        isPaginated
        label={translateTopVideos('title')}
        items={pageItems}
        isLoading={isLoading}
        emptyLabel={translateTopVideos('empty')}
        actions={[
          {
            icon: <Repeat2 className="size-4" />,
            tooltip: quickActions('remixThisVideo'),
            isVisible: (video) => Boolean(video.id),
            onClick: setRemixVideo,
          },
        ]}
        rowSidebar={{
          kind: 'post',
          getId: (video) => video.id,
          getTitle: (video) => video.title || video.hook || 'Untitled video',
          render: (video) => (
            <div className="space-y-3">
              <PlatformBadge platform={video.platform} />
              <p>{video.description || video.hook || video.title}</p>
              {video.publishedAt && <TableDateCell value={video.publishedAt} />}
            </div>
          ),
        }}
        columns={[
          {
            className: 'w-10',
            header: '#',
            key: 'rank',
            render: (video) => (
              <span className="font-semibold text-foreground/70">
                {rankedVideos.findIndex((entry) => entry.id === video.id) + 1}
              </span>
            ),
          },
          {
            className: 'min-w-56',
            header: translateTopVideos('columns.video'),
            key: 'title',
            render: (video) => (
              <div className="flex flex-col gap-2">
                <span className="font-semibold text-foreground">
                  {video.title || video.hook || 'Untitled'}
                </span>
                {video.publishedAt ? (
                  <TableDateCell hasTime={false} value={video.publishedAt} />
                ) : null}
              </div>
            ),
          },
          {
            className: 'min-w-32',
            header: translateTopVideos('columns.platform'),
            key: 'platform',
            render: (video) => <PlatformBadge platform={video.platform} />,
          },
          {
            className: 'text-right tabular-nums min-w-24',
            header: (
              <AnalyticsMetricLabel metric="views">
                {translateTopVideos('columns.views')}
              </AnalyticsMetricLabel>
            ),
            key: 'views',
            render: (video) => (
              <span className="font-semibold text-foreground">
                {video.views == null && video.viewCount == null
                  ? '—'
                  : formatCompactNumber(video.views ?? video.viewCount ?? 0)}
              </span>
            ),
          },
          {
            className: 'text-right tabular-nums min-w-32',
            header: (
              <AnalyticsMetricLabel metric="engagementRate">
                {metricLabels('engagementRate')}
              </AnalyticsMetricLabel>
            ),
            key: 'engagementRate',
            render: (video) => (
              <span className="font-semibold text-foreground">
                {!Number.isFinite(video.engagementRate) ||
                (video.views == null && video.engagementRate === 0)
                  ? '—'
                  : `${video.engagementRate.toFixed(2)}%`}
              </span>
            ),
          },
          {
            className: 'min-w-20 text-right',
            header: translateTopVideos('columns.score'),
            key: 'viralScore',
            render: (video) => {
              const rank =
                rankedVideos.findIndex((entry) => entry.id === video.id) + 1;

              return (
                <Badge
                  isSolid={rank <= 3}
                  value={Math.round(video.viralScore || 0)}
                  variant={rank <= 3 ? 'default' : 'secondary'}
                />
              );
            },
          },
          {
            className: 'min-w-40',
            header: translate('whyItWorks'),
            key: 'persuasionHighlight',
            render: (video) =>
              video.persuasionHighlight ? (
                <div className="max-w-sm space-y-2 break-words">
                  <Badge
                    value={`${video.persuasionHighlight.label} · ${video.persuasionHighlight.score}`}
                    variant="secondary"
                  />
                  {video.persuasionHighlight.analysisNote ? (
                    <Collapsible>
                      <CollapsibleTrigger className="py-1 text-left text-xs">
                        {translate('evaluatorObservation')}
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <Text
                          as="p"
                          size="sm"
                          className="whitespace-pre-wrap break-words"
                        >
                          {video.persuasionHighlight.analysisNote}
                        </Text>
                      </CollapsibleContent>
                    </Collapsible>
                  ) : (
                    <Text as="p" size="sm" color="subtle-60">
                      {translate('noWrittenPersuasionExplanation')}
                    </Text>
                  )}
                </div>
              ) : (
                <Text as="p" size="sm" color="subtle-60">
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">
                    {translate('noPersuasionAnalysis')}
                  </span>
                </Text>
              ),
          },
        ]}
        getRowKey={(video) => video.id || video.externalId || ''}
      />
      <Pagination
        currentPage={currentPage}
        onPageChange={goToPage}
        totalItems={rankedVideos.length}
        totalLabel={translateTotal('videos', { count: rankedVideos.length })}
        totalPages={totalPages}
      />

      <HookRemixModal
        video={remixVideo}
        isOpen={remixVideo !== null}
        onClose={() => setRemixVideo(null)}
      />
    </div>
  );
}
