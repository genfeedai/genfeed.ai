'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardEmptySize,
  PageScope,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createPublishingPostsFilterRoute,
} from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import type {
  IBrandWithStats,
  IOrgLeaderboardItem,
} from '@services/analytics/analytics.service';
import AppTable from '@ui/display/table/Table';
import TableRowSummary from '@ui/display/table/TableRowSummary';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { BLOCK_GAP_CLASS } from '@ui/styles/block-spacing';
import { Newspaper, TrendingUp, Users } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import AnalyticsBrandSummary from '@/features/analytics/brands-list/analytics-brand-summary';
import TopPostsSection from '@/features/analytics/components/analytics/top-posts/TopPostsSection';
import LeaderboardCard from '@/features/analytics/components/leaderboard/LeaderboardCard';
import {
  entityColumn,
  postsColumn,
  rankColumn,
} from '@/features/analytics/components/leaderboard/leaderboard-columns';
import type { TopPostData } from '@/hooks/data/analytics/use-top-posts/use-top-posts';

type AnalyticsOverviewLeaderboardsProps = {
  basePath: string;
  performanceQuery?: string;
  brandsLeaderboard: IBrandWithStats[];
  hasBrandLeaderboard: boolean;
  hasOrgLeaderboard: boolean;
  hasTopPosts: boolean;
  isLeaderboardLoading: boolean;
  isTopPostsLoading: boolean;
  orgsLeaderboard: IOrgLeaderboardItem[];
  scope: PageScope;
  topPosts: TopPostData[];
};

export default function AnalyticsOverviewLeaderboards({
  basePath,
  performanceQuery,
  brandsLeaderboard,
  hasBrandLeaderboard,
  hasOrgLeaderboard,
  hasTopPosts,
  isLeaderboardLoading,
  isTopPostsLoading,
  orgsLeaderboard,
  scope,
  topPosts,
}: AnalyticsOverviewLeaderboardsProps) {
  const translate = useTranslations('pages.analytics.overview');

  const { href } = useOrgUrl();
  const leaderboardT = useTranslations('common.leaderboard');
  const rowSidebarT = useTranslations('ui.rowSidebar');
  const fieldsT = useTranslations('ui.rowSidebar.fields');
  const summaryT = useTranslations('ui.rowSidebar.analytics');
  const scopedBasePath =
    scope === PageScope.SUPERADMIN ? basePath : href(basePath);
  const publishingHref = (path: string) =>
    scope === PageScope.SUPERADMIN ? path : href(path);
  const orgsColumns: TableColumn<IOrgLeaderboardItem>[] = useMemo(
    () => [
      rankColumn((item) => item.rank),
      entityColumn('Organization', (item) => ({
        href: `${scopedBasePath}/organizations/${item.organization.id}`,
        name: item.organization.name,
        src: item.organization.logo,
      })),
      postsColumn(leaderboardT('posts'), (item) => item.totalPosts),
    ],
    [leaderboardT, scopedBasePath],
  );

  const brandsColumns: TableColumn<IBrandWithStats>[] = useMemo(
    () => [
      rankColumn(
        (item) =>
          brandsLeaderboard.findIndex((brand) => brand.id === item.id) + 1,
      ),
      entityColumn('Brand', (item) => ({
        href: `${scopedBasePath}/brands/${item.id}`,
        name: item.name,
        src: item.logo,
      })),
      postsColumn(leaderboardT('posts'), (item) => item.totalPosts),
    ],
    [brandsLeaderboard, leaderboardT, scopedBasePath],
  );

  return (
    <div
      className={cn(
        'grid grid-cols-1 items-stretch lg:grid-cols-3',
        BLOCK_GAP_CLASS,
      )}
    >
      {hasTopPosts || isTopPostsLoading ? (
        <TopPostsSection
          performanceQuery={performanceQuery}
          posts={topPosts}
          isLoading={isTopPostsLoading}
          basePath={publishingHref(APP_ROUTES.PUBLISHING.POSTS)}
          viewAllHref={publishingHref(
            createPublishingPostsFilterRoute({ publicationState: 'posted' }),
          )}
        />
      ) : (
        <EmptyState
          surface="card"
          size={CardEmptySize.SM}
          icon={Newspaper}
          title={translate('topPostsWillSurfaceHere')}
          description={translate('asSoonAsPostsStart')}
          actions={
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
              >
                <Link href={publishingHref(APP_ROUTES.PUBLISHING.OVERVIEW)}>
                  {translate('draftContent')}
                </Link>
              </Button>
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                <Link
                  href={publishingHref(
                    createPublishingPostsFilterRoute({
                      publicationState: 'posted',
                    }),
                  )}
                >
                  {translate('browsePublishedPosts')}
                </Link>
              </Button>
            </div>
          }
        />
      )}

      <div
        className={cn(
          'grid grid-cols-1',
          BLOCK_GAP_CLASS,
          scope === PageScope.SUPERADMIN
            ? 'md:grid-cols-2 lg:col-span-2'
            : 'lg:col-span-2',
        )}
      >
        {scope === PageScope.SUPERADMIN &&
          (hasOrgLeaderboard || isLeaderboardLoading ? (
            <LeaderboardCard
              isLoading={isLeaderboardLoading && !hasOrgLeaderboard}
              title={translate('topOrganizations')}
              viewAllHref={`${scopedBasePath}/organizations`}
            >
              <AppTable<IOrgLeaderboardItem>
                items={orgsLeaderboard}
                isLoading={false}
                framed={false}
                columns={orgsColumns}
                getRowKey={(item, index) => `${item.organization.id}-${index}`}
                emptyLabel={translate('noOrganizationsFound')}
                rowSidebar={{
                  getId: (item) => item.organization.id,
                  getSubtitle: (item) =>
                    summaryT('rankLabel', { rank: item.rank }),
                  getTitle: (item) =>
                    item.organization.name || rowSidebarT('unknown'),
                  kind: 'organization',
                  render: (item) => (
                    <TableRowSummary
                      facts={[
                        {
                          id: 'rank',
                          label: fieldsT('rank'),
                          value: item.rank,
                        },
                        {
                          id: 'posts',
                          label: fieldsT('posts'),
                          value: item.totalPosts.toLocaleString('en-US'),
                        },
                        {
                          id: 'engagement',
                          label: fieldsT('engagement'),
                          value: item.totalEngagement.toLocaleString('en-US'),
                        },
                      ]}
                      openHref={`${scopedBasePath}/organizations/${item.organization.id}`}
                      openLabel={summaryT('openOrganization')}
                    />
                  ),
                }}
              />
            </LeaderboardCard>
          ) : (
            <EmptyState
              surface="card"
              size={CardEmptySize.SM}
              icon={Users}
              title={translate('organizationRankingsNeedMoreTracked')}
              description={translate('onceOrganizationsStartProducingEnough')}
              actions={
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    asChild
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                  >
                    <Link href={`${scopedBasePath}/organizations`}>
                      {translate('reviewOrganizations')}
                    </Link>
                  </Button>
                </div>
              }
            />
          ))}

        {hasBrandLeaderboard || isLeaderboardLoading ? (
          <LeaderboardCard
            isLoading={isLeaderboardLoading && !hasBrandLeaderboard}
            title={translate('topBrands')}
            viewAllHref={`${scopedBasePath}/brands`}
          >
            <AppTable<IBrandWithStats>
              items={brandsLeaderboard}
              isLoading={false}
              framed={false}
              columns={brandsColumns}
              getRowKey={(item, index) => `${item.id}-${index}`}
              emptyLabel={translate('noBrandsFound')}
              rowSidebar={{
                getId: (item) => item.id,
                getSubtitle: (item) => item.organizationName,
                getTitle: (item) => item.name || rowSidebarT('unknown'),
                kind: 'brand',
                render: (item) => (
                  <AnalyticsBrandSummary
                    brand={item}
                    openHref={`${scopedBasePath}/brands/${item.id}`}
                  />
                ),
              }}
            />
          </LeaderboardCard>
        ) : (
          <EmptyState
            surface="card"
            size={CardEmptySize.SM}
            icon={TrendingUp}
            title={translate('brandRankingsWillUnlockAfter')}
            description={translate('thisSectionComparesBrandsOnce')}
            actions={
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <Button
                  asChild
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                >
                  <Link href={`${scopedBasePath}/brands`}>
                    {translate('reviewBrands')}
                  </Link>
                </Button>
              </div>
            }
          />
        )}
      </div>
    </div>
  );
}
