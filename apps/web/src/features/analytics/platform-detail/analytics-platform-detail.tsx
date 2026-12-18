'use client';

import { ButtonSize, ButtonVariant, PageScope } from '@genfeedai/contracts';
import { sumEngagement } from '@genfeedai/contracts/analytics';
import { APP_ROUTES, ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import {
  formatCompactNumberIntl,
  formatPercentageSimple,
} from '@helpers/formatting/format/format.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import type { Post } from '@models/content/post.model';
import { logger } from '@services/core/logger.service';
import { BrandsService } from '@services/social/brands.service';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import Card from '@ui/card/Card';
import Table from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import {
  ArrowLeft,
  ArrowRight,
  ChartColumn,
  Eye,
  Flame,
  Heart,
  Trophy,
  Video,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import PostDetailPanel from '@/features/posts/detail/PostDetailPanel';

export interface AnalyticsPlatformDetailProps {
  brandId: string;
  platform: string;
  basePath?: string;
}

const EMPTY_POSTS: Post[] = [];

export default function AnalyticsPlatformDetail({
  brandId,
  platform,
  basePath = APP_ROUTES.ANALYTICS.ROOT,
}: AnalyticsPlatformDetailProps) {
  const translate = useTranslations('pages.analytics.platformDetail');

  const router = useRouter();
  const { href } = useOrgUrl();

  const [selectedPostId, setSelectedPostId] = useSelectedIdParam();

  const postsQuery = useAuthedQuery({
    queryFn: async (service) => {
      try {
        const postsData = await service.findBrandPosts(brandId, {
          limit: ITEMS_PER_PAGE * 8,
          page: 1,
          sort: '-createdAt',
        });
        return postsData.filter(
          (post) => post.platform?.toLowerCase() === platform.toLowerCase(),
        );
      } catch (error) {
        logger.error('Failed to fetch platform analytics', error);
        throw error;
      }
    },
    queryKey: ['analytics', 'platform-detail', brandId, platform],
    service: (token: string) => BrandsService.getInstance(token),
  });
  const posts = postsQuery.data ?? EMPTY_POSTS;
  // A failed read paints the same empty page as before, never a stuck skeleton.
  const isLoading = postsQuery.isLoading;

  const totalViews = posts.reduce(
    (sum, post) => sum + (post.totalViews || 0),
    0,
  );

  const totalLikes = posts.reduce(
    (sum, post) => sum + (post.totalLikes || 0),
    0,
  );

  const totalComments = posts.reduce(
    (sum, post) => sum + (post.totalComments || 0),
    0,
  );

  const totalShares = posts.reduce(
    (sum, post) => sum + (post.totalShares || 0),
    0,
  );

  const totalSaves = posts.reduce(
    (sum, post) => sum + (post.totalSaves || 0),
    0,
  );

  const totalEngagement = sumEngagement({
    comments: totalComments,
    likes: totalLikes,
    saves: totalSaves,
    shares: totalShares,
  });
  const avgEngagementRate =
    posts.length > 0
      ? posts.reduce((sum, post) => sum + (post.avgEngagementRate || 0), 0) /
        posts.length
      : 0;
  const avgViewsPerPost = posts.length > 0 ? totalViews / posts.length : 0;
  const bestPost = posts.reduce(
    (best, post) =>
      (post.totalViews || 0) > (best.totalViews || 0) ? post : best,
    posts[0],
  );

  const platformLabel =
    platform.charAt(0).toUpperCase() + platform.slice(1).toLowerCase();

  return (
    <Container
      label={`${platformLabel} Performance`}
      icon={ChartColumn}
      left={
        <Button
          onClick={() => router.push(`${basePath}/brands/${brandId}`)}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.SM}
          icon={<ArrowLeft className="size-4" />}
          label={translate('backToBrand')}
        />
      }
    >
      <KPISection
        title={`${platformLabel} Metrics`}
        gridCols={{ desktop: 3, mobile: 1 }}
        className="bg-background"
        isLoading={isLoading}
        items={[
          {
            icon: Video,
            analyticsMetric: 'posts' as const,
            label: translate('totalPosts'),
            value: posts.length,
          },
          {
            icon: Eye,
            analyticsMetric: 'views' as const,
            label: translate('totalViews'),
            value: formatCompactNumberIntl(totalViews),
          },
          {
            icon: ChartColumn,
            analyticsMetric: 'views' as const,
            label: translate('avgViewsPost'),
            analyticsMetricVariant: 'perPost' as const,
            value: formatCompactNumberIntl(avgViewsPerPost),
          },
          {
            icon: Heart,
            analyticsMetric: 'engagement' as const,
            label: translate('totalEngagement'),
            value: formatCompactNumberIntl(totalEngagement),
          },
          {
            icon: Flame,
            analyticsMetric: 'engagementRate' as const,
            label: translate('engagementRate'),
            value: formatPercentageSimple(avgEngagementRate, 2),
          },
          {
            icon: Trophy,
            analyticsMetric: 'views' as const,
            label: translate('bestPerforming'),
            value: bestPost
              ? formatCompactNumberIntl(bestPost.totalViews || 0)
              : 0,
          },
        ]}
      />

      <Card label={`All ${platformLabel} Posts (${posts.length})`}>
        <div className="-mx-4 overflow-x-auto">
          <Table
            items={posts}
            isLoading={isLoading}
            emptyLabel={`No posts found on ${platformLabel}`}
            getRowKey={(post) => post.id}
            onRowClick={(post) => setSelectedPostId(post.id)}
            columns={[
              {
                header: translate('preview'),
                key: 'thumbnail',
                render: (post) => (
                  <div className="flex items-center gap-3">
                    {post.ingredients?.[0]?.thumbnailUrl ? (
                      <Image
                        src={post.ingredients?.[0]?.thumbnailUrl}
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
                        {post.ingredients?.[0]?.metadataLabel || 'No caption'}
                      </Link>
                    </div>
                  </div>
                ),
              },
              {
                header: translate('published'),
                key: 'publishedAt',
                render: (post) => <TableDateCell value={post.publishedAt} />,
              },
              {
                header: (
                  <AnalyticsMetricLabel metric="views">
                    {translate('views')}
                  </AnalyticsMetricLabel>
                ),
                key: 'totalViews',
                render: (post) => (
                  <span className="font-mono font-semibold">
                    {formatCompactNumberIntl(post.totalViews || 0)}
                  </span>
                ),
              },
              {
                header: (
                  <AnalyticsMetricLabel metric="likes">
                    {translate('likes')}
                  </AnalyticsMetricLabel>
                ),
                key: 'totalLikes',
                render: (post) => (
                  <span className="font-mono">
                    {formatCompactNumberIntl(post.totalLikes || 0)}
                  </span>
                ),
              },
              {
                header: (
                  <AnalyticsMetricLabel metric="comments">
                    {translate('comments')}
                  </AnalyticsMetricLabel>
                ),
                key: 'totalComments',
                render: (post) => (
                  <span className="font-mono">
                    {formatCompactNumberIntl(post.totalComments || 0)}
                  </span>
                ),
              },
              {
                header: (
                  <AnalyticsMetricLabel metric="shares">
                    {translate('shares')}
                  </AnalyticsMetricLabel>
                ),
                key: 'totalShares',
                render: (post) => (
                  <span className="font-mono">
                    {formatCompactNumberIntl(post.totalShares || 0)}
                  </span>
                ),
              },
              {
                header: (
                  <AnalyticsMetricLabel metric="engagementRate">
                    {translate('engRate')}
                  </AnalyticsMetricLabel>
                ),
                key: 'engagementRate',
                render: (post) => (
                  <span className="font-mono">
                    {formatPercentageSimple(post.avgEngagementRate || 0, 2)}
                  </span>
                ),
              },
            ]}
            actions={[
              {
                icon: <ArrowRight className="size-4" />,
                onClick: (post) => setSelectedPostId(post.id),
                tooltip: translate('viewPostDetails'),
              },
            ]}
          />
        </div>
      </Card>

      <PostDetailPanel
        postId={selectedPostId}
        scope={PageScope.ANALYTICS}
        onClose={() => setSelectedPostId(null)}
      />
    </Container>
  );
}
