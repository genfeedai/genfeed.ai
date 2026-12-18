'use client';

import { usePostsLayout } from '@contexts/posts/posts-layout-context';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { TargetExecutionState, TurboRunItemStatus } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isBrandResourceReady,
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { BrandsService } from '@services/social/brands.service';
import { TurboRunsService } from '@services/turbo/turbo-runs.service';
import { useQuery } from '@tanstack/react-query';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { buildSocialConnections } from '@ui/modals/brands/brand/ModalBrand.types';
import { BLOCK_GAP_CLASS, BLOCK_STACK_CLASS } from '@ui/styles/block-spacing';
import { useEffect, useMemo } from 'react';
import { OverviewContent } from '@/components/overview/OverviewLayout';
import type { AsyncState } from '@/props/shared';

import { isReadyToReview } from '../review/components/review-state';
import { buildAccountHealthRows } from './account-health.util';
import { buildBlockedTargetGroups } from './blocked-targets.util';
import { buildCadenceGaps } from './cadence-gaps.util';
import AccountHealthSection from './components/AccountHealthSection';
import BlockedTargetsSection from './components/BlockedTargetsSection';
import CadenceGapsSection from './components/CadenceGapsSection';
import Next24hQueueSection from './components/Next24hQueueSection';
import RecentlyPublishedSection from './components/RecentlyPublishedSection';
import { buildNext24hQueue } from './next-24h-queue.util';

const QUEUE_WINDOW_MS = 24 * 60 * 60 * 1000;

function asError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error('Publishing data unavailable');
}

function toAsyncState<T>({
  data,
  error,
  isError,
  isLoading,
}: {
  data: T;
  error: unknown;
  isError: boolean;
  isLoading: boolean;
}): AsyncState<T> {
  if (isError) return { error: asError(error), status: 'error' };
  if (isLoading) return { status: 'loading' };
  return { data, status: 'success' };
}

/**
 * Counts with the endpoint the Posts list reads (`GET /posts`), so the KPI and
 * the list it links to agree. The release-group query only lists targets that
 * already have a destination account, which leaves out drafts saved without
 * one. The Calendar and Queue sections keep using release groups.
 */
async function fetchPublicationTotal({
  brandId,
  getBrands,
  getOrganizations,
  organizationId,
  publicationState,
}: {
  brandId: string | undefined;
  getBrands: () => Promise<BrandsService>;
  getOrganizations: () => Promise<OrganizationsService>;
  organizationId: string | undefined;
  publicationState: 'posted' | 'not-posted';
}): Promise<number> {
  const query = { limit: 1, page: 1, publicationState };
  if (brandId) {
    const brands = await getBrands();
    return (await brands.findBrandPostsPage(brandId, query)).total;
  }
  if (!organizationId) return 0;
  const organizations = await getOrganizations();
  return (await organizations.findOrganizationPostsPage(organizationId, query))
    .total;
}

export default function PublishingOverviewPage() {
  const { credentials } = useBrand();
  const connections = useMemo(
    () => buildSocialConnections({ credentials }),
    [credentials],
  );
  const collectionScope = useCollectionScope();
  const { brandId, organizationId } = collectionScope;
  const isCollectionReady = isCollectionFetchReady(collectionScope);
  const isBrandReady = isBrandResourceReady(collectionScope);
  // A disabled query is not "loading" to react-query, so a page whose scope has
  // not resolved yet would read as empty. Treat it as loading instead.
  const isScopePending = !isCollectionReady;
  // On a brand route the account blocks always render and wait for the brand;
  // on an org route there is no brand to wait for, so they stay out.
  const isBrandRoute = collectionScope.pageScope === 'brand';
  const getTurboRunsService = useAuthedService((token: string) =>
    TurboRunsService.getInstance(token),
  );
  const getReleaseGroupsService = useAuthedService((token: string) =>
    ReleaseGroupsService.getInstance(token),
  );
  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const getCredentialsService = useAuthedService((token: string) =>
    CredentialsService.getInstance(token),
  );

  const turboRunsQuery = useQuery({
    enabled: isCollectionReady,
    queryKey: ['publish-overview-batches', organizationId, brandId],
    queryFn: async () => {
      const service = await getTurboRunsService();
      return service.getTurboRuns(brandId ? { brandId } : undefined);
    },
  });

  const notPostedTotalQuery = useQuery({
    enabled: isCollectionReady,
    queryKey: ['publish-overview-not-posted-total', organizationId, brandId],
    queryFn: () =>
      fetchPublicationTotal({
        brandId,
        getBrands: getBrandsService,
        getOrganizations: getOrganizationsService,
        organizationId,
        publicationState: 'not-posted',
      }),
  });

  const publishedTotalQuery = useQuery({
    enabled: isCollectionReady,
    queryKey: ['publish-overview-published-total', organizationId, brandId],
    queryFn: () =>
      fetchPublicationTotal({
        brandId,
        getBrands: getBrandsService,
        getOrganizations: getOrganizationsService,
        organizationId,
        publicationState: 'posted',
      }),
  });

  const now = useMemo(() => new Date(), []);

  const upcomingReleasesQuery = useQuery({
    enabled: isCollectionReady,
    queryKey: [
      'publish-overview-upcoming',
      organizationId,
      brandId,
      now.toISOString(),
    ],
    queryFn: async ({ signal }) => {
      const service = await getReleaseGroupsService();
      return service.findAllPages(
        {
          ...toBrandListParams({ brandId }),
          endDate: new Date(now.getTime() + QUEUE_WINDOW_MS).toISOString(),
          executionState: [TargetExecutionState.SCHEDULED],
          sort: 'scheduledDate: 1',
          startDate: now.toISOString(),
        },
        signal,
      );
    },
  });

  const failedReleasesQuery = useQuery({
    enabled: isCollectionReady,
    queryKey: ['publish-overview-failed', organizationId, brandId],
    queryFn: async ({ signal }) => {
      const service = await getReleaseGroupsService();
      return service.findAllPages(
        {
          ...toBrandListParams({ brandId }),
          executionState: [TargetExecutionState.FAILED],
        },
        signal,
      );
    },
  });

  const postedReleasesQuery = useQuery({
    enabled: isCollectionReady,
    queryKey: ['publish-overview-posted-recent', organizationId, brandId],
    queryFn: async ({ signal }) => {
      const service = await getReleaseGroupsService();
      return service.findAll(
        {
          ...toBrandListParams({ brandId }),
          limit: 100,
          publicationState: 'posted',
          sort: 'updatedAt: -1',
        },
        signal,
      );
    },
  });

  const accountHealthQuery = useQuery({
    enabled: isBrandReady,
    queryKey: ['publish-overview-account-health', organizationId, brandId],
    queryFn: async () => {
      const service = await getCredentialsService();
      return service.listBrandAccountHealth(brandId as string);
    },
  });

  const { setRefresh } = usePostsLayout();
  const refetchTurboRuns = turboRunsQuery.refetch;
  const refetchNotPostedTotal = notPostedTotalQuery.refetch;
  const refetchPublishedTotal = publishedTotalQuery.refetch;
  const refetchUpcomingReleases = upcomingReleasesQuery.refetch;
  const refetchFailedReleases = failedReleasesQuery.refetch;
  const refetchPostedReleases = postedReleasesQuery.refetch;
  const refetchAccountHealth = accountHealthQuery.refetch;
  // The toolbar's refresh, and the reload after the agent changes posts,
  // refetch every overview source.
  // use-effect-audit: ignore registers the refresh handler with the page
  useEffect(() => {
    setRefresh(() => () => {
      void Promise.all([
        refetchTurboRuns(),
        refetchNotPostedTotal(),
        refetchPublishedTotal(),
        refetchUpcomingReleases(),
        refetchFailedReleases(),
        refetchPostedReleases(),
        isBrandReady && refetchAccountHealth(),
      ]);
    });
    return () => setRefresh(() => () => {});
  }, [
    isBrandReady,
    refetchAccountHealth,
    refetchFailedReleases,
    refetchNotPostedTotal,
    refetchPostedReleases,
    refetchPublishedTotal,
    refetchTurboRuns,
    refetchUpcomingReleases,
    setRefresh,
  ]);

  const turboRuns = turboRunsQuery.data ?? [];
  const notPostedTotal = notPostedTotalQuery.data ?? 0;
  const publishedTotal = publishedTotalQuery.data ?? 0;
  const upcomingReleases = upcomingReleasesQuery.data ?? [];
  const failedReleases = failedReleasesQuery.data ?? [];
  const postedReleases = postedReleasesQuery.data ?? [];
  const accountHealth = accountHealthQuery.data ?? [];

  const next24hQueue = useMemo(
    () => buildNext24hQueue(upcomingReleases, now),
    [upcomingReleases, now],
  );
  const blockedTargetGroups = useMemo(
    () => buildBlockedTargetGroups(failedReleases),
    [failedReleases],
  );
  const cadenceGaps = useMemo(
    () =>
      buildCadenceGaps(
        { accountHealth, postedReleases, upcomingReleases },
        now,
      ),
    [accountHealth, postedReleases, upcomingReleases, now],
  );
  const accountHealthRows = useMemo(
    () => buildAccountHealthRows(accountHealth),
    [accountHealth],
  );

  const queueState = toAsyncState({
    data: next24hQueue,
    error: upcomingReleasesQuery.error,
    isError: upcomingReleasesQuery.isError,
    isLoading: isScopePending || upcomingReleasesQuery.isLoading,
  });
  const blockedState = toAsyncState({
    data: blockedTargetGroups,
    error: failedReleasesQuery.error,
    isError: failedReleasesQuery.isError,
    isLoading: isScopePending || failedReleasesQuery.isLoading,
  });
  const accountHealthState = toAsyncState({
    data: accountHealthRows,
    error: accountHealthQuery.error,
    isError: accountHealthQuery.isError,
    isLoading: !isBrandReady || accountHealthQuery.isLoading,
  });

  const cadenceError =
    accountHealthQuery.error ??
    postedReleasesQuery.error ??
    upcomingReleasesQuery.error;
  const isCadenceError =
    accountHealthQuery.isError ||
    postedReleasesQuery.isError ||
    upcomingReleasesQuery.isError;
  const isCadenceLoading =
    !isBrandReady ||
    accountHealthQuery.isLoading ||
    postedReleasesQuery.isLoading ||
    upcomingReleasesQuery.isLoading;
  const cadenceState = toAsyncState({
    data: cadenceGaps,
    error: cadenceError,
    isError: isCadenceError,
    isLoading: isCadenceLoading,
  });

  const retryQueue = () => void upcomingReleasesQuery.refetch();
  const retryBlocked = () => void failedReleasesQuery.refetch();
  const retryAccountHealth = () => void accountHealthQuery.refetch();
  const retryCadence = () => {
    void Promise.all([
      accountHealthQuery.refetch(),
      postedReleasesQuery.refetch(),
      upcomingReleasesQuery.refetch(),
    ]);
  };

  const reviewPulse = useMemo(() => {
    const turboRunList = Array.isArray(turboRuns) ? turboRuns : [];
    let ready = 0;
    let failed = 0;
    let pending = 0;

    for (const turboRun of turboRunList) {
      for (const item of turboRun.items ?? []) {
        if (isReadyToReview(item)) {
          ready += 1;
        } else if (item.status === TurboRunItemStatus.FAILED) {
          failed += 1;
        } else if (
          item.status === TurboRunItemStatus.PENDING ||
          item.status === TurboRunItemStatus.PROCESSING
        ) {
          pending += 1;
        }
      }
    }

    return {
      activeTurboRuns: turboRunList.length,
      failed,
      pending,
      ready,
    };
  }, [turboRuns]);

  const isMetricsLoading =
    isScopePending ||
    turboRunsQuery.isLoading ||
    notPostedTotalQuery.isLoading ||
    publishedTotalQuery.isLoading;
  const isMetricsError =
    turboRunsQuery.isError ||
    notPostedTotalQuery.isError ||
    publishedTotalQuery.isError;

  const kpiItems = [
    {
      isLoading: isMetricsLoading,
      label: 'Ready to review',
      value: reviewPulse.ready,
    },
    {
      isLoading: isMetricsLoading,
      label: 'Not posted',
      value: notPostedTotal,
    },
    {
      isLoading: isMetricsLoading,
      label: 'Published',
      value: publishedTotal,
    },
    {
      isLoading: isMetricsLoading,
      label: 'Failed items',
      value: reviewPulse.failed,
      tone: reviewPulse.failed > 0 ? ('destructive' as const) : undefined,
    },
  ];

  return (
    <OverviewContent
      header={
        <div className={BLOCK_STACK_CLASS}>
          <KPISection
            className="mb-0"
            size="sm"
            error={
              isMetricsError ? 'Publishing metrics could not be loaded.' : null
            }
            gridCols={{ desktop: 4, mobile: 2 }}
            isLoading={isMetricsLoading}
            items={kpiItems}
          />
          <div
            className={cn(
              'grid items-start @[60rem]:grid-cols-2',
              BLOCK_GAP_CLASS,
            )}
          >
            <div className={BLOCK_STACK_CLASS}>
              <Next24hQueueSection onRetry={retryQueue} state={queueState} />
              {blockedState.status !== 'success' ||
              blockedTargetGroups.length > 0 ? (
                <BlockedTargetsSection
                  onRetry={retryBlocked}
                  state={blockedState}
                />
              ) : null}
            </div>
            <RecentlyPublishedSection
              onRetry={() => void refetchPostedReleases()}
              state={toAsyncState({
                data: postedReleases,
                error: postedReleasesQuery.error,
                isError: postedReleasesQuery.isError,
                isLoading: isScopePending || postedReleasesQuery.isLoading,
              })}
            />
          </div>
          {isBrandRoute || isBrandReady ? (
            <div
              className={cn(
                'grid items-start @[60rem]:grid-cols-2',
                BLOCK_GAP_CLASS,
              )}
            >
              <AccountHealthSection
                connections={connections}
                onRetry={retryAccountHealth}
                state={accountHealthState}
              />
              <CadenceGapsSection
                connections={connections}
                onRetry={retryCadence}
                state={cadenceState}
              />
            </div>
          ) : null}
        </div>
      }
    />
  );
}
