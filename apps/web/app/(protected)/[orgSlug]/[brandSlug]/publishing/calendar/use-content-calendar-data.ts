import { ReleaseStatus } from '@genfeedai/contracts';
import type {
  IArticle,
  ICalendarSlot,
  IPostingCadence,
  IReleaseGroup,
  PostSpacingWarning,
} from '@genfeedai/contracts/interfaces';
import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { Newsletter } from '@models/content/newsletter.model';
import { ArticlesService } from '@services/content/articles.service';
import { NewslettersService } from '@services/content/newsletters.service';
import { PostingCadencesService } from '@services/content/posting-cadences.service';
import {
  type ReleaseGroupListQuery,
  ReleaseGroupsService,
} from '@services/content/release-groups.service';
import { logger } from '@services/core/logger.service';
import { useQueryClient } from '@tanstack/react-query';
import { type SetStateAction, useCallback, useEffect, useMemo } from 'react';
import type {
  CalendarSupplementaryData,
  ContentCalendarLoadOptions,
  ContentCalendarServices,
} from '@/features/posts/props/content-calendar-controller.props';
import { releaseTargets } from '@/features/posts/shared/release-status.helpers';

const LOAD_ERROR = 'Failed to load calendar content';
const EMPTY_ARTICLES: IArticle[] = [];
const EMPTY_NEWSLETTERS: Newsletter[] = [];
const EMPTY_RELEASES: IReleaseGroup[] = [];
const EMPTY_SLOTS: ICalendarSlot[] = [];
const EMPTY_CADENCES: IPostingCadence[] = [];

type CalendarSupplementaryServices = Pick<
  ContentCalendarServices,
  'articles' | 'cadences' | 'newsletters'
>;

function createReleaseGroupsService(token: string): ReleaseGroupsService {
  return ReleaseGroupsService.getInstance(token);
}

function createCalendarSupplementaryServices(
  token: string,
): CalendarSupplementaryServices {
  return {
    articles: ArticlesService.getInstance(token),
    cadences: PostingCadencesService.getInstance(token),
    newsletters: NewslettersService.getInstance(token),
  };
}

function resolveAction<T>(action: SetStateAction<T>, current: T): T {
  return typeof action === 'function'
    ? (action as (previous: T) => T)(current)
    : action;
}

/**
 * Loads everything the publishing calendar draws for one brand (or campaign)
 * and date window: articles, newsletters, releases, cadence slots and the
 * cadences themselves.
 *
 * Releases are fetched in their own query keyed by `filters` so toggling a
 * facet only re-reads releases instead of re-fetching articles, slots,
 * cadences and newsletters. A filter change keeps the current window's
 * releases on screen while the narrower read loads; another window or brand
 * never shows this one's events. The `set*` writers update the cached entry
 * the calendar is showing, so optimistic edits survive a revisit.
 */
export function useContentCalendarData({
  brandId,
  campaignId,
  dateRange,
  filters,
  notificationsService,
}: ContentCalendarLoadOptions) {
  const queryClient = useQueryClient();
  const startDate = dateRange?.start.toISOString() ?? null;
  const endDate = dateRange?.end.toISOString() ?? null;
  const hasDateWindow = startDate !== null && endDate !== null;

  const windowKey = useMemo(
    () => [
      'content-calendar',
      brandId || null,
      campaignId ?? null,
      { endDate, startDate },
    ],
    [brandId, campaignId, endDate, startDate],
  );
  const releasesQueryKey = useMemo(
    () => [...windowKey, 'releases', filters],
    [filters, windowKey],
  );
  const supplementaryQueryKey = useMemo(
    () => [...windowKey, 'supplementary'],
    [windowKey],
  );

  const releasesQuery = useAuthedQuery<ReleaseGroupsService, IReleaseGroup[]>({
    enabled: hasDateWindow,
    keepPreviousDataWithin: windowKey,
    queryFn: async (service, signal) => {
      if (!startDate || !endDate) {
        throw new Error('content_calendar_window_required');
      }

      // Empty facets are omitted rather than sent as empty arrays: the DTO
      // treats a present-but-empty filter as "match nothing".
      const releasesRequest: ReleaseGroupListQuery = {
        endDate,
        startDate,
        ...(brandId ? { brandId } : {}),
        ...(campaignId ? { campaignId } : {}),
        ...(filters.credentialId.length
          ? { credentialId: filters.credentialId }
          : {}),
        ...(filters.executionState.length
          ? { executionState: filters.executionState }
          : {}),
        ...(filters.platform.length ? { platform: filters.platform } : {}),
        ...(filters.source.length ? { source: filters.source } : {}),
        ...(filters.status.length ? { status: filters.status } : {}),
      };

      try {
        return await service.findAllPages(releasesRequest, signal);
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load calendar content', error);
        }
        throw error;
      }
    },
    queryKey: releasesQueryKey,
    refetchOnWindowFocus: true,
    staleTime: 0,
    service: createReleaseGroupsService,
  });

  const supplementaryQuery = useAuthedQuery<
    CalendarSupplementaryServices,
    CalendarSupplementaryData
  >({
    enabled: hasDateWindow && !campaignId,
    queryFn: async (services, signal) => {
      if (!startDate || !endDate) {
        throw new Error('content_calendar_window_required');
      }
      const articleQuery = {
        endDate,
        startDate,
        ...(brandId ? { brandId } : {}),
      };

      try {
        const [articles, slots, cadences, newsletters] = await Promise.all([
          services.articles.findAll(articleQuery, signal),
          brandId
            ? services.cadences.listSlots(
                { brandId, endDate, startDate },
                signal,
              )
            : Promise.resolve([]),
          brandId
            ? services.cadences.list(brandId, signal)
            : Promise.resolve([]),
          services.newsletters.findAllPages(brandId ? { brandId } : {}, signal),
        ]);
        return { articles, cadences, newsletters, slots };
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load calendar content', error);
        }
        throw error;
      }
    },
    queryKey: supplementaryQueryKey,
    service: createCalendarSupplementaryServices,
  });

  const releasesData = releasesQuery.data;
  // Read only committed schedules. Keep this query independent so a failed
  // advisory check never blocks the calendar or clears its cached releases.
  const scheduled = useMemo(
    () =>
      (releasesData ?? []).filter(
        (release) => release.status === ReleaseStatus.SCHEDULED,
      ),
    [releasesData],
  );
  const spacing = useAuthedQuery<ReleaseGroupsService, PostSpacingWarning[]>({
    enabled: scheduled.length > 0,
    service: createReleaseGroupsService,
    queryKey: [
      ...windowKey,
      'spacing',
      scheduled.map((release) => [
        release.id,
        release.scheduledAt,
        release.updatedAt,
        releaseTargets(release).map((target) => target.scheduledAt),
      ]),
    ],
    queryFn: (service, signal) =>
      service.releaseSpacing(
        scheduled.map((release) => release.id),
        signal,
      ),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const spacingByRelease = useMemo(() => {
    const result = new Map<string, PostSpacingWarning[]>();
    for (const warning of spacing.data ?? []) {
      if (warning.releaseId)
        result.set(warning.releaseId, [
          ...(result.get(warning.releaseId) ?? []),
          warning,
        ]);
    }
    return result;
  }, [spacing.data]);
  const supplementaryData = campaignId ? undefined : supplementaryQuery.data;
  const firstLoadError =
    releasesQuery.error && releasesData === undefined
      ? releasesQuery.error
      : !campaignId &&
          supplementaryQuery.error &&
          supplementaryData === undefined
        ? supplementaryQuery.error
        : null;
  // A failed first read says so; a failed background refresh keeps the
  // calendar that is on screen without a toast.
  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (firstLoadError) {
      notificationsService.error(LOAD_ERROR);
    }
  }, [firstLoadError, notificationsService]);

  const setReleases = useCallback(
    (action: SetStateAction<IReleaseGroup[]>) =>
      updateCachedQueries<IReleaseGroup[]>(
        queryClient,
        { queryKey: releasesQueryKey },
        (current) => resolveAction(action, current),
      ),
    [queryClient, releasesQueryKey],
  );

  const updateSupplementary = useCallback(
    (
      update: (current: CalendarSupplementaryData) => CalendarSupplementaryData,
    ) => {
      queryClient.setQueriesData<CalendarSupplementaryData>(
        { queryKey: supplementaryQueryKey },
        (current) => (current ? update(current) : current),
      );
    },
    [queryClient, supplementaryQueryKey],
  );

  const setSlots = useCallback(
    (action: SetStateAction<ICalendarSlot[]>) =>
      updateSupplementary((current) => ({
        ...current,
        slots: resolveAction(action, current.slots),
      })),
    [updateSupplementary],
  );

  const setCadences = useCallback(
    (action: SetStateAction<IPostingCadence[]>) =>
      updateSupplementary((current) => ({
        ...current,
        cadences: resolveAction(action, current.cadences),
      })),
    [updateSupplementary],
  );

  // Content changed elsewhere (the agent drafted or scheduled a post, an
  // article was saved): read the window again. The key is built from the
  // window's dates, so re-setting the same range would not refetch.
  const { refetch: refetchReleases } = releasesQuery;
  const { refetch: refetchSupplementary } = supplementaryQuery;
  const reload = useCallback(() => {
    void refetchReleases();
    void queryClient.invalidateQueries({ queryKey: [...windowKey, 'spacing'] });
    if (!campaignId) {
      void refetchSupplementary();
    }
  }, [
    campaignId,
    refetchReleases,
    refetchSupplementary,
    queryClient,
    windowKey,
  ]);

  return {
    articles: supplementaryData?.articles ?? EMPTY_ARTICLES,
    newsletters: supplementaryData?.newsletters ?? EMPTY_NEWSLETTERS,
    releases: releasesData ?? EMPTY_RELEASES,
    spacingByRelease,
    setReleases,
    slots: supplementaryData?.slots ?? EMPTY_SLOTS,
    setSlots,
    cadences: supplementaryData?.cadences ?? EMPTY_CADENCES,
    setCadences,
    reload,
    // The skeleton shows only while nothing is cached for this window yet.
    isLoading:
      releasesQuery.isPending || (!campaignId && supplementaryQuery.isPending),
  };
}
