'use client';
import { usePostsLayout } from '@contexts/posts/posts-layout-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  PageScope,
  TargetExecutionState,
  ViewType,
} from '@genfeedai/contracts';
import {
  createArtifactEditorRoute,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import {
  getPublishingPostHref,
  getPublishingReleaseHref,
  normalizePostsPlatform,
} from '@helpers/content/posts.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { ArticlesService } from '@services/content/articles.service';
import { NewslettersService } from '@services/content/newsletters.service';
import { PostsService } from '@services/content/posts.service';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQuery } from '@tanstack/react-query';
import CollectionSection from '@ui/collection/CollectionSection';
import AppTable from '@ui/display/table/Table';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Files } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import PublishingContentBoard from '@/features/posts/board/publishing-content-board';
import PostDetailPanel from '@/features/posts/detail/PostDetailPanel';
import PublishingContentIdentity from '@/features/posts/library/publishing-content-identity';
import {
  collectPublishingReleasePages,
  createPublishingContentAccounts,
  createPublishingContentLibraryItems,
  DEFAULT_PUBLISHING_CONTENT_SORT,
  filterPublishingContentLibraryItems,
  formatPublishingContentChannel,
  formatPublishingContentStatus,
  isPublishingItemAttention,
  type PublishingContentLibraryItem,
  parsePublishingContentSort,
  sortPublishingContentLibraryItems,
} from '@/features/posts/library/publishing-content-library.helpers';
import PublishingContentLibraryToolbar, {
  PublishingContentLibrarySearch,
} from '@/features/posts/library/publishing-content-library-toolbar';
import {
  type PublishingContentCollections,
  usePublishingInFlightOverlay,
} from '@/features/posts/library/use-publishing-in-flight-overlay';
import CapturedPostsList from '@/features/posts/list/captured-posts-list';
import { parsePostsSource } from '@/features/posts/list/posts-list-query';
import { targetManualPostAction } from '@/features/posts/release/release-actions';
import ReleaseDetailDrawer from '@/features/posts/release/release-detail-drawer';
import PublishingViewToggle from './publishing-view-toggle';
import { usePublishingContentColumns } from './use-publishing-content-columns';
import { usePublishingItemActions } from './use-publishing-item-actions';
import { usePublishingRowRefresh } from './use-publishing-row-refresh';

const EMPTY_COLLECTIONS: PublishingContentCollections = {
  articles: [],
  newsletters: [],
  posts: [],
  releases: [],
};

export default function PublishingContentLibrary() {
  const translate = useTranslations('pages.posts.list.collection');
  const emptyT = useTranslations('ui.emptyStates.posts');
  const translateTotal = useTranslations('ui.listTotals');
  const { brandId, isReady, organizationId, pageScope } = useCollectionScope();
  const { credentials } = useBrand();
  const libraryKey = ['publishing-posts-library', organizationId, brandId];
  const isFetchReady = isCollectionFetchReady({
    brandId,
    isReady,
    organizationId,
    pageScope,
  });
  const { setViewToggleNode, setLeadingNode, setIsRefreshing, setRefresh } =
    usePostsLayout();
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams?.toString() ?? '';
  const parsedSearchParams = useMemo(
    () => new URLSearchParams(searchParamsString),
    [searchParamsString],
  );
  const source = parsePostsSource(parsedSearchParams.get('source'));
  // The Extension source lists captured posts, not releases or articles.
  const isCapturedView = source !== undefined;
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const getArticlesService = useAuthedService(
    useCallback((token: string) => ArticlesService.getInstance(token), []),
  );
  const getNewslettersService = useAuthedService(
    useCallback((token: string) => NewslettersService.getInstance(token), []),
  );
  const getPostsService = useAuthedService(
    useCallback((token: string) => PostsService.getInstance(token), []),
  );

  const getReleasesService = useAuthedService(
    useCallback((token: string) => ReleaseGroupsService.getInstance(token), []),
  );
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const {
    data: loadedCollections = EMPTY_COLLECTIONS,
    dataUpdatedAt: loadedDataUpdatedAt,
    error,
    isFetching,
    isLoading,
    refetch,
  } = useQuery<PublishingContentCollections>({
    enabled: isFetchReady && !isCapturedView,
    queryFn: async ({ signal }) => {
      if (!organizationId) {
        return EMPTY_COLLECTIONS;
      }

      const [
        articlesService,
        newslettersService,
        postsService,
        releasesService,
      ] = await Promise.all([
        getArticlesService(),
        getNewslettersService(),
        getPostsService(),
        getReleasesService(),
      ]);
      const collectionQuery = {
        ...toBrandListParams({ brandId }),
        organizationId: organizationId,
        sort: 'createdAt: -1',
      };

      const [articles, newsletters, posts, releases] = await Promise.all([
        articlesService.findAllPages(collectionQuery, signal),
        newslettersService.findAllPages(collectionQuery, signal),
        postsService.findAllPages(collectionQuery, signal),
        collectPublishingReleasePages(
          (page) =>
            releasesService.findAllPage(
              { ...(brandId ? { brandId } : {}), page, limit: 100 },
              signal,
            ),
          signal,
        ),
      ]);

      return { articles, newsletters, posts, releases };
    },
    queryKey: libraryKey,
  });

  const collections = usePublishingInFlightOverlay({
    brandId,
    enabled: isFetchReady && !isCapturedView,
    getPostsService,
    getReleasesService,
    loadedCollections,
    loadedDataUpdatedAt,
    organizationId,
  });

  // use-effect-audit: ignore reports a load failure to the logger and notifications
  useEffect(() => {
    if (!error) {
      return;
    }

    logger.error('Failed to load publishing content library', error);
    notificationsService.error('Failed to load content library');
  }, [error, notificationsService]);

  const items = useMemo(
    () =>
      createPublishingContentLibraryItems({
        ...collections,
        credentials: credentials ?? [],
      }),
    [collections, credentials],
  );
  const postsById = useMemo(
    () => new Map(collections.posts.map((post) => [post.id, post])),
    [collections.posts],
  );
  const channelOptions = useMemo(
    () =>
      [...new Set(items.flatMap((item) => item.channels ?? [item.channel]))]
        .map((value) => ({
          label: formatPublishingContentChannel(value),
          value,
        }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    [items],
  );
  const accountOptions = useMemo(
    () => createPublishingContentAccounts(credentials ?? []),
    [credentials],
  );
  const statusOptions = useMemo(
    () =>
      [...new Set(items.map((item) => item.status))]
        .map((value) => ({
          label: formatPublishingContentStatus(value),
          value,
        }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    [items],
  );

  const isBoard = (parsedSearchParams.get('view') ?? 'board') === 'board';
  const requestedChannel = parsedSearchParams.get('platform') || 'all';
  const channel = requestedChannel;
  const status = useMemo(() => {
    const values = parsedSearchParams.getAll('status');
    const publication = parsedSearchParams.get('publicationState');
    const selected = values.length
      ? values
      : publication === 'posted'
        ? ['published']
        : publication === 'not-posted'
          ? ['not-posted']
          : [];
    return selected
      .filter((value) => value !== 'all')
      .map((value) => (value === 'public' ? 'published' : value));
  }, [parsedSearchParams]);
  const search = parsedSearchParams.get('search') || '';
  const requestedPage = Number.parseInt(
    parsedSearchParams.get('page') || '1',
    10,
  );
  const currentPage = Number.isFinite(requestedPage)
    ? Math.max(1, requestedPage)
    : 1;

  const sort = parsePublishingContentSort(parsedSearchParams.get('sort'));
  const filteredItems = useMemo(
    () =>
      sortPublishingContentLibraryItems(
        filterPublishingContentLibraryItems(items, {
          channel,
          search,
          status,
        }),
        sort,
      ),
    [channel, items, search, sort, status],
  );
  // A status filter already narrows the list, so it is the only section then.
  const isAttentionSectionShown = status.length === 0;
  const attentionItems = isAttentionSectionShown
    ? filteredItems.filter(isPublishingItemAttention)
    : [];
  // A post needing attention appears only in Needs you.
  const listItems = isAttentionSectionShown
    ? filteredItems.filter((item) => !isPublishingItemAttention(item))
    : filteredItems;
  const totalPages = Math.max(1, Math.ceil(listItems.length / ITEMS_PER_PAGE));
  const visiblePage = Math.min(currentPage, totalPages);
  const pageItems = listItems.slice(
    (visiblePage - 1) * ITEMS_PER_PAGE,
    visiblePage * ITEMS_PER_PAGE,
  );
  const hasActiveFilters =
    channel !== 'all' || status.length > 0 || Boolean(search);

  const replaceQueryParam = useCallback(
    (
      key:
        | 'view'
        | 'page'
        | 'platform'
        | 'post'
        | 'search'
        | 'sort'
        | 'source'
        | 'status'
        | 'release',
      value: string | string[],
    ) => {
      const params = new URLSearchParams(searchParamsString);
      params.delete(key);
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && item !== 'all' && !(key === 'page' && item === '1'))
          params.append(key, item);
      }
      if (key === 'release') {
        params.delete('post');
      }
      if (key === 'post') {
        params.delete('release');
      }
      if (key === 'status') {
        params.delete('publicationState');
      }
      if (key !== 'page' && key !== 'post' && key !== 'release') {
        params.delete('page');
      }

      const queryString = params.toString();
      router.replace(queryString ? `${pathname}?${queryString}` : pathname, {
        scroll: false,
      });
    },
    [pathname, router, searchParamsString],
  );

  const clearFilters = useCallback(() => {
    const params = new URLSearchParams(searchParamsString);
    for (const key of [
      'page',
      'platform',
      'publicationState',
      'source',
      'status',
    ]) {
      params.delete(key);
    }
    const queryString = params.toString();
    router.replace(queryString ? `${pathname}?${queryString}` : pathname, {
      scroll: false,
    });
  }, [pathname, router, searchParamsString]);

  const getDetailHref = useCallback(
    (item: PublishingContentLibraryItem) => {
      // The title opens the editor; the row opens the drawer. A release has
      // no editor of its own, so its title opens its first channel's post.
      if (item.release) {
        const firstTargetId = Array.isArray(item.release.targets)
          ? item.release.targets[0]?.id
          : undefined;
        return href(
          firstTargetId
            ? getPublishingPostHref(firstTargetId)
            : getPublishingReleaseHref(item.id),
        );
      }
      if (item.type === 'post') {
        return href(getPublishingPostHref(item.id));
      }
      return href(createArtifactEditorRoute(item.type, item.id));
    },
    [href],
  );

  const openRowOverlay = useCallback(
    (item: PublishingContentLibraryItem) => {
      if (item.release) {
        replaceQueryParam('release', item.id);
        return;
      }
      if (item.type === 'post') {
        replaceQueryParam('post', item.id);
        return;
      }
      router.push(getDetailHref(item));
    },
    [getDetailHref, replaceQueryParam, router],
  );

  const activeRowId =
    parsedSearchParams.get('release') ?? parsedSearchParams.get('post');
  const selectedRelease =
    collections.releases?.find(
      (release) => release.id === parsedSearchParams.get('release'),
    ) ?? null;
  const reconcileItem = usePublishingRowRefresh({
    collections,
    getPostsService,
    getReleasesService,
    libraryKey,
    refetch,
  });

  const mutateRelease = async (
    action: string,
    mutation: (service: ReleaseGroupsService) => Promise<unknown>,
  ) => {
    setPendingAction(action);
    setDrawerError(null);
    try {
      await mutation(await getReleasesService());
      if (selectedRelease) await reconcileItem(selectedRelease.id, true);
    } catch (error) {
      setDrawerError(
        getJsonApiErrorMessage(error, 'The post could not be updated.'),
      );
    } finally {
      setPendingAction(null);
    }
  };

  const { renderItemActions } = usePublishingItemActions({
    getPostsService,
    getReleasesService,
    onItemRemoved: (item) => {
      if (activeRowId === item.id) {
        replaceQueryParam(item.release ? 'release' : 'post', '');
      }
    },
    onOpen: openRowOverlay,
    pendingAction,
    postsById,
    reconcileItem,
    setPendingAction,
  });

  const renderIdentity = (item: PublishingContentLibraryItem) => (
    <PublishingContentIdentity
      accounts={item.accounts}
      channels={item.channels ?? [item.channel]}
      format={item.format}
      media={item.media}
      title={item.title}
      summary={item.summary}
      titleHref={getDetailHref(item)}
    />
  );

  const columns = usePublishingContentColumns(postsById, renderIdentity);

  // use-effect-audit: ignore registers the toolbar nodes with the page shell
  useEffect(() => {
    setViewToggleNode(
      isCapturedView ? null : (
        <PublishingViewToggle
          includeGrid={false}
          activeView={isBoard ? ViewType.KANBAN : ViewType.LIST}
          onViewModeChange={(mode) => replaceQueryParam('view', mode)}
        />
      ),
    );
    setLeadingNode(
      <PublishingContentLibrarySearch
        searchValue={search}
        onSearchChange={(value) => replaceQueryParam('search', value)}
      >
        <PublishingContentLibraryToolbar
          accountOptions={accountOptions}
          channelOptions={channelOptions}
          channelValue={channel}
          isAttached
          items={items}
          sortValue={sort}
          sourceValue={source}
          statusOptions={statusOptions}
          statusValue={status}
          onChannelChange={(value) => replaceQueryParam('platform', value)}
          onClear={clearFilters}
          onSortChange={(value) =>
            replaceQueryParam(
              'sort',
              !isBoard && value === DEFAULT_PUBLISHING_CONTENT_SORT
                ? ''
                : value,
            )
          }
          onSourceChange={(value) => replaceQueryParam('source', value ?? '')}
          onStatusChange={(value) => replaceQueryParam('status', value)}
        />
      </PublishingContentLibrarySearch>,
    );

    return () => {
      setLeadingNode(null);
      setViewToggleNode(null);
    };
  }, [
    accountOptions,
    channel,
    channelOptions,
    clearFilters,
    items,
    replaceQueryParam,
    search,
    setLeadingNode,
    setViewToggleNode,
    isBoard,
    isCapturedView,
    sort,
    source,
    status,
    statusOptions,
  ]);

  const refreshCapturedList = useCallback(async (): Promise<void> => {
    await refetch();
  }, [refetch]);

  // use-effect-audit: ignore registers the page refresh handler with the shell
  useEffect(() => {
    // The captured list owns the refresh action.
    if (!isCapturedView) setRefresh(() => refreshCapturedList);
    return () => {
      if (!isCapturedView) setRefresh(() => () => {});
    };
  }, [isCapturedView, refreshCapturedList, setRefresh]);

  // use-effect-audit: ignore mirrors the fetch state into the page shell
  useEffect(() => {
    setIsRefreshing(isFetching);
    return () => setIsRefreshing(false);
  }, [isFetching, setIsRefreshing]);

  const emptyConfig = error
    ? { icon: Files, title: emptyT('unavailableTitle') }
    : hasActiveFilters
      ? {
          action: { label: emptyT('clearFilters'), onClick: clearFilters },
          description: emptyT('filteredDescription'),
          icon: Files,
          title: emptyT('filteredTitle'),
        }
      : {
          description: emptyT('description'),
          icon: Files,
          title: emptyT('title'),
        };

  if (isCapturedView) {
    const capturedPlatform = normalizePostsPlatform(channel);
    return (
      <CapturedPostsList
        currentPage={currentPage}
        onPageChange={(page) => replaceQueryParam('page', String(page))}
        platform={capturedPlatform === 'all' ? undefined : capturedPlatform}
        scope={PageScope.PUBLISHING}
        search={search}
        sort="createdAt: -1"
      />
    );
  }

  return (
    <div className="@container space-y-6">
      {isBoard ? (
        <>
          {hasActiveFilters && !isLoading && filteredItems.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <InlineMessage role="status" tone="muted">
                {emptyT('filteredTitle')}
              </InlineMessage>
              {channel !== 'all' || status.length > 0 ? (
                <Button
                  label={emptyT('clearFilters')}
                  onClick={clearFilters}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              ) : null}
            </div>
          ) : null}
          <PublishingContentBoard
            getTitleHref={getDetailHref}
            hasError={Boolean(error)}
            isLoading={isLoading}
            items={filteredItems}
            onReleaseChanged={async (releaseId, updated) => {
              // Publishing a live post again answers with a new release.
              if (updated.id === releaseId)
                await reconcileItem(releaseId, true);
              else await refetch();
            }}
            onRetry={refetch}
            postsById={postsById}
            renderActions={renderItemActions}
            sortBySchedule={!parsedSearchParams.has('sort')}
          />
        </>
      ) : (
        <>
          {attentionItems.length > 0 ? (
            <CollectionSection
              title={translate('needsYou')}
              itemCount={attentionItems.length}
            >
              <AppTable<PublishingContentLibraryItem>
                columns={columns}
                hideHeader
                items={attentionItems}
                renderRowActions={renderItemActions}
                getItemId={(item) => item.id}
                getRowKey={(item) => `${item.type}:${item.id}`}
                activeRowId={activeRowId}
                onRowClick={openRowOverlay}
              />
            </CollectionSection>
          ) : null}
          <CollectionSection isLoading={isLoading}>
            <AppTable<PublishingContentLibraryItem>
              columns={columns}
              emptyLabel={emptyT('title')}
              empty={emptyConfig}
              getItemId={(item) => item.id}
              hideHeader
              getRowKey={(item) => `${item.type}:${item.id}`}
              activeRowId={activeRowId}
              isLoading={isLoading}
              items={pageItems}
              onRowClick={openRowOverlay}
              renderRowActions={renderItemActions}
            />
          </CollectionSection>
          <div className="mt-4">
            <Pagination
              totalItems={listItems.length}
              totalLabel={translateTotal('posts', { count: listItems.length })}
              currentPage={visiblePage}
              totalPages={totalPages}
              onPageChange={(page) => replaceQueryParam('page', String(page))}
            />
          </div>
        </>
      )}
      <ReleaseDetailDrawer
        brandId={brandId}
        release={selectedRelease}
        error={drawerError}
        pendingAction={pendingAction}
        reconnectHref={settingsModalHref('brand/accounts')}
        onChangeCampaign={(campaignId) => {
          if (selectedRelease)
            void mutateRelease('release:campaign', (service) =>
              service.update(selectedRelease.id, { campaignId }),
            );
        }}
        onClose={() => replaceQueryParam('release', '')}
        onRescheduleRelease={(scheduledDate) => {
          if (selectedRelease)
            void mutateRelease('release:reschedule', (service) =>
              service.update(selectedRelease.id, { scheduledDate }),
            );
        }}
        onRescheduleTarget={(targetId, scheduledDate) => {
          if (selectedRelease)
            void mutateRelease(`target:reschedule:${targetId}`, (service) =>
              service.updateTarget(selectedRelease.id, targetId, {
                scheduledDate,
              }),
            );
        }}
        onResumeRelease={() => {
          if (selectedRelease)
            void mutateRelease('release:resume', (service) =>
              service.resume(selectedRelease.id),
            );
        }}
        onRetryTarget={(targetId) => {
          if (selectedRelease)
            void mutateRelease(`target:retry:${targetId}`, (service) =>
              service.updateTarget(selectedRelease.id, targetId, {
                executionState: TargetExecutionState.SCHEDULED,
              }),
            );
        }}
        onCompleteManualPost={(targetId, postUrl) => {
          if (selectedRelease)
            void mutateRelease(targetManualPostAction(targetId), (service) =>
              service.completeManualPost(selectedRelease.id, targetId, postUrl),
            );
        }}
        onSkipManualPost={(targetId) => {
          if (selectedRelease)
            void mutateRelease(targetManualPostAction(targetId), (service) =>
              service.skipManualPost(selectedRelease.id, targetId),
            );
        }}
      />
      <PostDetailPanel
        postId={parsedSearchParams.get('post')}
        scope={PageScope.PUBLISHING}
        onClose={() => replaceQueryParam('post', '')}
      />
    </div>
  );
}
