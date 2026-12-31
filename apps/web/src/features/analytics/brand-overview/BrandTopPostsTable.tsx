'use client';

import { PostStatus } from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import {
  getPublishingPostHref,
  getPublishingPostsHref,
} from '@helpers/content/posts.helper';
import {
  formatCompactNumberIntl,
  formatPercentageSimple,
} from '@helpers/formatting/format/format.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { Post } from '@models/content/post.model';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import Table from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import { ArrowRight, Video } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';

type PostWithAnalytics = Post & {
  totalViews?: number;
  totalLikes?: number;
  totalComments?: number;
  engagementRate?: number;
};

type BrandTopPostsTableProps = {
  isLoadingPosts: boolean;
  onSelectPost: (postId: string) => void;
  topPosts: Post[];
};

export default function BrandTopPostsTable({
  isLoadingPosts,
  onSelectPost,
  topPosts,
}: BrandTopPostsTableProps) {
  const translate = useTranslations('pages.analytics.brandOverview');

  const { href } = useOrgUrl();

  return (
    <WorkspaceSurface
      actions={
        <Link
          href={getPublishingPostsHref({ status: PostStatus.PUBLIC })}
          className="text-sm text-primary hover:underline flex items-center gap-1"
        >
          {translate('viewAll')}
        </Link>
      }
      density="compact"
      flush
      title={translate('recentPostsTop5')}
      tone="outlined"
    >
      <Table
        framed={false}
        items={topPosts}
        isLoading={isLoadingPosts}
        emptyLabel={translate('noPublishedPostsFoundFor')}
        getRowKey={(post) => post.id}
        onRowClick={(post) => onSelectPost(post.id)}
        columns={[
          {
            header: translate('preview'),
            key: 'thumbnail',
            render: (post) => {
              const ingredient = post.ingredients?.[0];
              const thumbnailUrl =
                ingredient?.thumbnailUrl || ingredient?.ingredientUrl;
              return (
                <div className="flex items-center gap-3">
                  {thumbnailUrl ? (
                    <Image
                      src={thumbnailUrl}
                      alt={translate('postThumbnail')}
                      width={64}
                      height={64}
                      className="size-16 object-cover"
                    />
                  ) : (
                    <div className="size-16 bg-muted flex items-center justify-center">
                      <Video className="size-5 text-muted-foreground" />
                    </div>
                  )}
                  <div className="max-w-xs">
                    <Link
                      className="block font-medium line-clamp-2 text-sm hover:underline"
                      href={href(getPublishingPostHref(post.id))}
                    >
                      {stripHtmlToPlainText(post.description) ||
                        ingredient?.metadataLabel ||
                        'Untitled'}
                    </Link>
                  </div>
                </div>
              );
            },
          },
          {
            header: translate('platform'),
            key: 'platform',
            render: (post) => (
              <div className="flex items-center justify-center">
                {post.platform
                  ? getPlatformIcon(post.platform, 'size-5')
                  : null}
              </div>
            ),
          },
          {
            header: translate('published'),
            key: 'publishedAt',
            render: (post) => (
              <TableDateCell hasTime={false} value={post.publishedAt} />
            ),
          },
          {
            header: (
              <AnalyticsMetricLabel metric="views">
                {translate('views')}
              </AnalyticsMetricLabel>
            ),
            className: 'text-right tabular-nums',
            key: 'totalViews',
            render: (post) => {
              const postWithAnalytics = post as PostWithAnalytics;
              return (
                <span className="font-mono font-semibold">
                  {postWithAnalytics.totalViews == null
                    ? '—'
                    : formatCompactNumberIntl(postWithAnalytics.totalViews)}
                </span>
              );
            },
          },
          {
            header: (
              <AnalyticsMetricLabel metric="likes">
                {translate('likes')}
              </AnalyticsMetricLabel>
            ),
            className: 'text-right tabular-nums',
            key: 'totalLikes',
            render: (post) => {
              const postWithAnalytics = post as PostWithAnalytics;
              return (
                <span className="font-mono">
                  {postWithAnalytics.totalLikes == null
                    ? '—'
                    : formatCompactNumberIntl(postWithAnalytics.totalLikes)}
                </span>
              );
            },
          },
          {
            header: (
              <AnalyticsMetricLabel metric="comments">
                {translate('comments')}
              </AnalyticsMetricLabel>
            ),
            className: 'text-right tabular-nums',
            key: 'totalComments',
            render: (post) => {
              const postWithAnalytics = post as PostWithAnalytics;
              return (
                <span className="font-mono">
                  {postWithAnalytics.totalComments == null
                    ? '—'
                    : formatCompactNumberIntl(postWithAnalytics.totalComments)}
                </span>
              );
            },
          },
          {
            header: (
              <AnalyticsMetricLabel metric="engagementRate">
                {translate('engRate')}
              </AnalyticsMetricLabel>
            ),
            className: 'text-right tabular-nums',
            key: 'engagementRate',
            render: (post) => {
              const postWithAnalytics = post as PostWithAnalytics;
              return (
                <span className="font-mono">
                  {postWithAnalytics.engagementRate == null ||
                  !areDerivedMetricsPermitted(post.platform)
                    ? '—'
                    : formatPercentageSimple(
                        postWithAnalytics.engagementRate,
                        2,
                      )}
                </span>
              );
            },
          },
        ]}
        actions={[
          {
            icon: <ArrowRight className="size-4" />,
            onClick: (post) => onSelectPost(post.id),
            tooltip: translate('viewPostDetails'),
          },
        ]}
      />
    </WorkspaceSurface>
  );
}
