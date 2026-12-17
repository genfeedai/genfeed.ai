'use client';

import { usePostsLayout } from '@contexts/posts/posts-layout-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  usePostRemixModal,
  usePostRepurposeModal,
} from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  ModelCategory,
  PageScope,
  type Platform,
  PostRepurposeMode,
  PostStatus,
  TargetExecutionState,
  ViewType,
  WebSocketEventStatus,
} from '@genfeedai/contracts';
import { mapPostStatusToCanonicalWrite } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import {
  ACCOUNT_GENERATION_POST_SOURCE,
  APP_ROUTES,
  createArtifactEditorRoute,
  createBrandAppRoute,
  createPublishingApprovalsRoute,
  ITEMS_PER_PAGE,
  PUBLISHING_POSTS_QUERY_KEYS,
} from '@genfeedai/contracts/constants';
import type {
  IIngredient,
  IPost,
  IPreset,
} from '@genfeedai/contracts/interfaces';
import type { IFiltersState } from '@genfeedai/contracts/interfaces/utils/filters.interface';
import {
  getPublishingPostHref,
  normalizePostsPlatform,
} from '@helpers/content/posts.helper';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { viewerKeyPart } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import type { ContentProps } from '@props/layout/content.props';
import { PostsService } from '@services/content/posts.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { PresetsService } from '@services/elements/presets.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { BrandsService } from '@services/social/brands.service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WebSocketPaths } from '@utils/network/websocket.util';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useConfirmPostRemoval } from '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal';
import { usePostTranslation } from '@/features/posts/hooks/use-post-translation/use-post-translation';
import { buildPostsCardActions } from '@/features/posts/list/components/PostsCardActions';
import { buildPostsTableActions } from '@/features/posts/list/components/PostsTableActions';
import { buildPostsTableColumns } from '@/features/posts/list/components/PostsTableColumns';
import {
  getAvailablePlatforms,
  getCredentialForPlatform,
} from '@/features/posts/list/components/posts-credential.helpers';
import { generatePosts } from '@/features/posts/list/components/posts-generate.helpers';
import {
  fetchPosts,
  type PostsListResult,
} from '@/features/posts/list/components/posts-query.helpers';
import {
  buildPostsListQueryKey,
  getDefaultPostsSort,
  hasLivePosts,
  type PostsPublicationState,
  type PublishingPostsView,
} from '@/features/posts/list/posts-list-query';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';

// Shared empty fallbacks. These must be module-level constants so an omitted
// prop keeps a stable identity.
const EMPTY_POST_PRESETS: IPreset[] = [];
const EMPTY_POSTS: IPost[] = [];

// View type constants (exported so component can import them)
export const VIEW_TYPE_GRID = ViewType.GRID;
export const VIEW_TYPE_TABLE = ViewType.TABLE;

export const getDefaultSort = getDefaultPostsSort;

export interface UsePostsListParams {
  initialPostPresets?: IPreset[];
  initialPagination?: PostsListResult['pagination'];
  initialPosts?: IPost[];
  platform?: string;
  /** `null` = all lifecycle states; omit for scope default (not-posted on publisher). */
  publicationState?: PostsPublicationState | null;
  scope: ContentProps['scope'];
  status?: PostStatus;
  onRewriteWithAgent?: (post: IPost) => void;
  onSuggestScheduleWithAgent?: (post: IPost) => void;
}

export function usePostsList({
  initialPostPresets,
  initialPagination,
  initialPosts,
  platform: platformParam,
  publicationState: publicationStateProp,
  scope,
  status: statusProp,
  onRewriteWithAgent,
  onSuggestScheduleWithAgent,
}: UsePostsListParams) {
  // `?? []` inline would mint a fresh array on every render. Memoize the
  // fallbacks so an omitted prop stays referentially stable.
  const translateCollection = useTranslations('pages.posts.list.collection');
  const translateColumns = useTranslations('pages.posts.list.builders.columns');
  const translateTableActions = useTranslations(
    'pages.posts.list.builders.tableActions',
  );
  const translateCardActions = useTranslations(
    'pages.posts.list.builders.cardActions',
  );
  const hydratedPosts = useMemo(
    () => initialPosts ?? EMPTY_POSTS,
    [initialPosts],
  );
  const hydratedPagination = useMemo(
    () =>
      initialPagination ?? {
        page: 1,
        pageSize: ITEMS_PER_PAGE,
        total: hydratedPosts.length,
        totalPages: 1,
      },
    [initialPagination, hydratedPosts.length],
  );
  // Explicit `null` means the Posts library (every lifecycle state). Undefined
  // keeps the historical publisher default (not posted yet).
  const publicationState =
    publicationStateProp === null
      ? undefined
      : (publicationStateProp ??
        (scope === PageScope.PUBLISHING && !statusProp
          ? 'not-posted'
          : undefined));

  const platform = normalizePostsPlatform(platformParam);
  const platformFilter = platform !== 'all' ? platform : undefined;

  const { credentials } = useBrand();
  const { brandId, isReady, organizationId, pageScope } = useCollectionScope();
  const isFetchReady = isCollectionFetchReady({
    brandId,
    isReady,
    organizationId,
    pageScope,
  });

  const router = useRouter();
  const { href } = useOrgUrl();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams?.toString() ?? '';
  const parsedSearchParams = useMemo(
    () => new URLSearchParams(searchParamsString),
    [searchParamsString],
  );
  const status = statusProp;

  // The admin organization / brand filter lives in the subbar and the URL.
  const adminOrg = parsedSearchParams.get('organization') || '';
  const adminBrand = parsedSearchParams.get('brand') || '';

  const { openIngredientSidebar } = useIngredientSidebar();
  const confirmPostRemoval = useConfirmPostRemoval();
  const { openPostRemixModal } = usePostRemixModal();
  const { openPostRepurposeModal } = usePostRepurposeModal();

  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );

  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );

  const getPresetsService = useAuthedService((token: string) =>
    PresetsService.getInstance(token),
  );

  const [isGenerating, setIsGenerating] = useState(false);
  const [selectedPostId, setSelectedPostId] = useSelectedIdParam();

  const postsRef = useRef<IPost[]>([]);

  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const browserTimezone = useMemo(() => getBrowserTimezone(), []);

  const { setFiltersNode, setRefresh, setViewToggleNode } = usePostsLayout();

  const [viewType, setViewType] = useState<ViewType>(VIEW_TYPE_TABLE);

  const { isReady: isSocketReady, subscribe: subscribeToSocket } =
    useSocketManager();

  const searchQueryParam = parsedSearchParams.get('search') || '';
  const sortQueryParam =
    parsedSearchParams.get('sort') || getDefaultSort(status);

  const [filters, setFilters] = useState<IFiltersState>(() => ({
    format: '',
    provider: '',
    search: searchQueryParam,
    sort: sortQueryParam,
    status: status || '',
    type: '',
  }));

  useResetOnChange([searchQueryParam, sortQueryParam, status], () => {
    setFilters((prev) => ({
      ...prev,
      search: searchQueryParam,
      sort: sortQueryParam,
      status: status || '',
    }));
  });

  const currentPage = Number(parsedSearchParams.get('page')) || 1;

  const filterSearch = filters.search;
  const filterStatus = Array.isArray(filters.status)
    ? filters.status[0]
    : filters.status;
  const filterSort = filters.sort;

  const queryClient = useQueryClient();

  const postsQueryKey = buildPostsListQueryKey({
    adminBrand,
    adminOrg,
    scope,
    brandId,
    organizationId,
    platformFilter,
    publicationState,
    currentPage,
    filterSearch,
    filterSort: filterSort || '',
    filterStatus: filterStatus || '',
    status,
  });

  const {
    data: postsResult = {
      pagination: hydratedPagination,
      posts: hydratedPosts,
    },
    isLoading,
    refetch: refreshPosts,
    error: postsError,
  } = useQuery<PostsListResult>({
    enabled: scope === PageScope.SUPERADMIN || isFetchReady,
    initialData:
      initialPosts != null
        ? {
            pagination: hydratedPagination,
            posts: hydratedPosts,
          }
        : undefined,
    staleTime: initialPosts != null ? Number.POSITIVE_INFINITY : undefined,
    queryFn: () =>
      fetchPosts({
        adminBrand,
        adminOrg,
        brandId,
        currentPage,
        filterSearch,
        filterSort,
        filterStatus,
        getBrandsService,
        getOrganizationsService,
        getPostsService,
        organizationId,
        platformFilter,
        publicationState,
        scope,
        status,
      }),
    queryKey: postsQueryKey,
  });
  const { pagination, posts } = postsResult;

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (postsError instanceof Error) {
      logger.error('GET /posts failed', postsError);
    }
  }, [postsError]);

  const setPosts = useCallback(
    (updatedPosts: IPost[]) => {
      queryClient.setQueryData<PostsListResult>(postsQueryKey, (current) => ({
        pagination: current?.pagination ?? pagination,
        posts: updatedPosts,
      }));
    },
    [queryClient, pagination, ...postsQueryKey, postsQueryKey],
  );

  const findAllPosts = useCallback(() => refreshPosts(), [refreshPosts]);

  // use-effect-audit: ignore subscribes to a websocket
  useEffect(() => {
    if (!isSocketReady || !brandId) return;
    return subscribeToSocket(
      WebSocketPaths.brand(brandId),
      (data: { event?: string }) => {
        if (data.event === 'account-generation-progress') void findAllPosts();
      },
    );
  }, [brandId, isSocketReady, subscribeToSocket, findAllPosts]);

  // use-effect-audit: ignore keeps refs to the latest callbacks and values
  useEffect(() => {
    postsRef.current = posts;
  }, [posts]);

  const { orgId, userId } = useAuthIdentity();
  const presetsQuery = useQuery<IPreset[]>({
    enabled: scope === PageScope.PUBLISHING && initialPostPresets === undefined,
    queryFn: async () => {
      try {
        const presetsService = await getPresetsService();
        if (!presetsService) {
          return EMPTY_POST_PRESETS;
        }

        const presetsData = (await presetsService.findAllPages({
          category: ModelCategory.TEXT,
        })) as IPreset[];

        return presetsData.filter((preset) =>
          preset.key.startsWith('preset.text.post.'),
        );
      } catch (error) {
        logger.error('Failed to load post presets', error);
        throw error;
      }
    },
    queryKey: ['post-presets', organizationId, viewerKeyPart(userId, orgId)],
    refetchOnWindowFocus: false,
    retry: false,
  });
  // A publishing page's cached presets are never handed to another scope.
  const postPresets =
    initialPostPresets ??
    (scope === PageScope.PUBLISHING ? presetsQuery.data : undefined) ??
    EMPTY_POST_PRESETS;

  const handlePostEvaluated = useCallback(
    (postId: string, score: number) => {
      const updatedPosts = postsRef.current.map((post) =>
        post.id === postId ? { ...post, evalScore: score } : post,
      );
      setPosts(updatedPosts);
    },
    [setPosts],
  );

  const getCredentialForCurrentPlatform = useCallback(
    (p: Platform) => getCredentialForPlatform(p, credentials),
    [credentials],
  );

  const availablePlatforms = useMemo(
    () => getAvailablePlatforms(credentials),
    [credentials],
  );

  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (
      isLoading ||
      pagination.totalPages < 1 ||
      currentPage <= pagination.totalPages
    ) {
      return;
    }

    const params = new URLSearchParams(searchParamsString);
    if (pagination.totalPages === 1) {
      params.delete('page');
    } else {
      params.set('page', String(pagination.totalPages));
    }
    const queryString = params.toString();
    router.replace(queryString ? `${pathname}?${queryString}` : pathname, {
      scroll: false,
    });
  }, [
    currentPage,
    isLoading,
    pagination.totalPages,
    pathname,
    router,
    searchParamsString,
  ]);

  const hasPublicPosts = useMemo(() => hasLivePosts(posts), [posts]);

  const handleDelete = useCallback(
    (post: IPost) => {
      confirmPostRemoval([post], async () => {
        await findAllPosts();
      });
    },
    [confirmPostRemoval, findAllPosts],
  );

  /**
   * Full post surface at `/publishing/posts/:id` — same PostDetail as the list
   * sheet (threads, @grok, first comment, media). Not the thin form-only shell.
   * Carry the list URL for optional return navigation.
   */
  const handleEditPost = useCallback(
    (post: IPost) => {
      const editorRoute = createArtifactEditorRoute('post', post.id);
      const postOrganizationSlug =
        post.organization &&
        typeof post.organization === 'object' &&
        'slug' in post.organization &&
        typeof post.organization.slug === 'string'
          ? post.organization.slug
          : '';
      const editorHref =
        scope === PageScope.SUPERADMIN &&
        postOrganizationSlug &&
        post.brand?.slug
          ? createBrandAppRoute(
              postOrganizationSlug,
              post.brand.slug,
              editorRoute,
            )
          : href(editorRoute);

      router.push(editorHref);
    },
    [href, router, scope],
  );

  const handleOpenPostDetail = useCallback(
    (post: IPost) => {
      setSelectedPostId(post.id);
    },
    [setSelectedPostId],
  );

  const handleViewIngredient = useCallback(
    (post: IPost) => {
      const ingredient = post.ingredients?.[0] as IIngredient | undefined;
      if (!ingredient) {
        return;
      }

      openIngredientSidebar(ingredient);
    },
    [openIngredientSidebar],
  );

  const handleOpenPlatformUrl = useCallback((post: IPost) => {
    if (post.platformUrl) {
      window.open(post.platformUrl, '_blank', 'noopener,noreferrer');
    }
  }, []);

  const handleRemixPost = useCallback(
    (post: IPost) => {
      openPostRemixModal(post, async (description, label) => {
        const service = await getPostsService();
        const remixPost = await service.createRemix(
          post.id,
          description,
          label,
        );
        notificationsService.success('Remix post created as draft');
        router.push(href(getPublishingPostHref(remixPost.id)));
      });
    },
    [getPostsService, notificationsService, openPostRemixModal, router, href],
  );

  const handleRepurposePost = useCallback(
    (post: IPost) => {
      openPostRepurposeModal(
        { id: post.id, label: post.label, platform: post.platform },
        async (platform, mode) => {
          const service = await getPostsService();
          const draft = await service.repurpose(post.id, { mode, platform });
          if (mode === PostRepurposeMode.AGENT) {
            notificationsService.success(
              'Rewritten draft sent to the review queue',
            );
            router.push(
              href(
                createPublishingApprovalsRoute({
                  run: draft.reviewTurboRunId,
                  filter: draft.reviewTurboRunId ? 'ready' : undefined,
                }),
              ),
            );
          } else {
            notificationsService.success('Repurposed draft created');
            router.push(href(getPublishingPostHref(draft.id)));
          }
        },
      );
    },
    [
      getPostsService,
      notificationsService,
      openPostRepurposeModal,
      router,
      href,
    ],
  );

  const { openPostTranslation: handleTranslatePost } = usePostTranslation({
    onTranslated: findAllPosts,
  });

  const handleRetryPost = useCallback(
    async (post: IPost) => {
      try {
        const postsService = await getPostsService();
        if (post.source === ACCOUNT_GENERATION_POST_SOURCE) {
          // A failed generation retries under a new request key; publishing is untouched.
          await postsService.retryAccountGeneration(
            post.id,
            crypto.randomUUID(),
          );
          notificationsService.success('Generation retry started');
        } else {
          await postsService.retry(post.id);
          notificationsService.success('Post queued for retry');
        }
      } catch (error) {
        notificationsService.error('Failed to retry post. Please try again.');
        logger.error('Failed to retry post', error);
      } finally {
        await findAllPosts();
      }
    },
    [findAllPosts, getPostsService, notificationsService],
  );

  const columns = useMemo(
    () =>
      buildPostsTableColumns({
        browserTimezone,
        hasPublicPosts,
        onEvaluated: handlePostEvaluated,
        onOpenIngredient: openIngredientSidebar,
        onStatusChanged: () => findAllPosts(),
        scope,
        translate: translateColumns,
      }),
    [
      hasPublicPosts,
      browserTimezone,
      scope,
      handlePostEvaluated,
      openIngredientSidebar,
      findAllPosts,
      translateColumns,
    ],
  );

  const actions = useMemo(
    () =>
      buildPostsTableActions({
        onDelete: handleDelete,
        onEdit: handleEditPost,
        onOpenPlatformUrl: handleOpenPlatformUrl,
        onRemix: handleRemixPost,
        onRepurpose: handleRepurposePost,
        onTranslate: handleTranslatePost,
        onRewriteWithAgent,
        onRetry: handleRetryPost,
        onSuggestScheduleWithAgent,
        onViewIngredient: handleViewIngredient,
        scope,
        translate: translateTableActions,
      }),
    [
      scope,
      handleDelete,
      handleEditPost,
      handleOpenPlatformUrl,
      handleRemixPost,
      handleRepurposePost,
      handleTranslatePost,
      onRewriteWithAgent,
      handleRetryPost,
      onSuggestScheduleWithAgent,
      handleViewIngredient,
      translateTableActions,
    ],
  );

  const editableStatuses = useMemo(
    () => [
      PostStatus.SCHEDULED,
      PostStatus.DRAFT,
      PostStatus.FAILED,
      PostStatus.PROCESSING,
    ],
    [],
  );

  const handleStatusChange = useCallback(
    async (post: IPost, nextStatus: PostStatus) => {
      try {
        await (await getPostsService()).patch(
          post.id,
          mapPostStatusToCanonicalWrite(nextStatus),
        );
        await findAllPosts();
      } catch (error) {
        notificationsService.error(translateCollection('statusFailed'));
        logger.error('Failed to update post status', error);
      }
    },
    [getPostsService, findAllPosts, notificationsService, translateCollection],
  );

  const { primaryCardAction, secondaryCardActions: baseSecondaryCardActions } =
    useMemo(
      () =>
        buildPostsCardActions({
          editableStatuses,
          onDelete: handleDelete,
          onEdit: handleEditPost,
          onOpenPlatformUrl: handleOpenPlatformUrl,
          onRemix: handleRemixPost,
          onRepurpose: handleRepurposePost,
          onTranslate: handleTranslatePost,
          onRewriteWithAgent,
          onRetry: handleRetryPost,
          onSuggestScheduleWithAgent,
          onViewIngredient: handleViewIngredient,
          scope,
          translate: translateCardActions,
        }),
      [
        editableStatuses,
        handleDelete,
        handleEditPost,
        handleOpenPlatformUrl,
        handleRemixPost,
        handleRepurposePost,
        handleTranslatePost,
        onRewriteWithAgent,
        handleRetryPost,
        onSuggestScheduleWithAgent,
        handleViewIngredient,
        scope,
        translateCardActions,
      ],
    );

  const secondaryCardActions = useMemo(
    () => [
      ...baseSecondaryCardActions,
      ...(scope === PageScope.SUPERADMIN
        ? []
        : [
            PostStatus.DRAFT,
            PostStatus.SCHEDULED,
            PostStatus.PUBLIC,
            PostStatus.PRIVATE,
            PostStatus.UNLISTED,
          ].map((nextStatus) => ({
            key: `status:${nextStatus}`,
            label: translateCollection('setStatus', { status: nextStatus }),
            icon: null,
            isVisible: (post: IPost) =>
              [
                PostStatus.DRAFT,
                PostStatus.SCHEDULED,
                PostStatus.PUBLIC,
                PostStatus.PRIVATE,
                PostStatus.UNLISTED,
              ].includes(post.status as PostStatus) &&
              post.status !== nextStatus,
            onClick: (post: IPost) => {
              void handleStatusChange(post, nextStatus);
            },
          }))),
    ],
    [baseSecondaryCardActions, scope, translateCollection, handleStatusChange],
  );

  // use-effect-audit: ignore registers the page refresh handler with the shell
  useEffect(() => {
    setRefresh(() => () => {
      void refreshPosts();
    });
    return () => {
      setRefresh(() => () => {});
    };
  }, [setRefresh, refreshPosts]);

  const processingPostIds = useMemo(
    () =>
      posts
        .filter(
          (post) =>
            post.targetExecutionState === TargetExecutionState.PUBLISHING,
        )
        .map((post) => post.id)
        .sort(),
    [posts],
  );

  // use-effect-audit: ignore subscribes to an external event source
  useEffect(() => {
    if (!isSocketReady || processingPostIds.length === 0) {
      return;
    }

    const unsubscribes: Array<() => void> = [];

    processingPostIds.forEach((postId) => {
      const postEventPath = WebSocketPaths.publication(postId);
      const unsubscribe = subscribeToSocket(
        postEventPath,
        (data: { status: string; result?: IPost; error?: string }) => {
          if (
            data.status === WebSocketEventStatus.COMPLETED ||
            data.status === WebSocketEventStatus.FAILED
          ) {
            findAllPosts();
          }
        },
      );
      if (unsubscribe) {
        unsubscribes.push(unsubscribe);
      }
    });

    return () => {
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
    };
  }, [processingPostIds, isSocketReady, subscribeToSocket, findAllPosts]);

  const handleFiltersChange = useCallback(
    (newFilters: IFiltersState) => {
      setFilters(newFilters);

      const params = new URLSearchParams(searchParamsString);

      const statusValue = Array.isArray(newFilters.status)
        ? newFilters.status[0] || ''
        : newFilters.status;

      if (scope !== PageScope.SUPERADMIN && statusValue === PostStatus.DRAFT) {
        params.delete('status');
      } else if (statusValue) {
        params.set('status', statusValue);
      } else {
        params.delete('status');
      }

      if (newFilters.search) {
        params.set('search', newFilters.search);
      } else {
        params.delete('search');
      }

      if (newFilters.sort && newFilters.sort !== 'createdAt: -1') {
        params.set('sort', newFilters.sort);
      } else {
        params.delete('sort');
      }

      params.delete('page');

      const queryString = params.toString();
      const newUrl = queryString ? `${pathname}?${queryString}` : pathname;

      router.replace(newUrl, { scroll: false });
    },
    [pathname, router, searchParamsString, scope],
  );

  const sortOptions = useMemo(
    () => [
      { label: 'Newest First', value: 'createdAt: -1' },
      { label: 'Oldest First', value: 'createdAt: 1' },
      { label: 'Scheduled (Latest)', value: 'scheduledDate: -1' },
      { label: 'Scheduled (Earliest)', value: 'scheduledDate: 1' },
    ],
    [],
  );

  const handleSearchChange = useCallback(
    (value: string) => {
      if (value === filterSearch) {
        return;
      }
      handleFiltersChange({ ...filters, search: value });
    },
    [filterSearch, filters, handleFiltersChange],
  );

  const handleGenerate = useCallback(
    async (
      prompt: string,
      count?: number,
      selectedPlatform?: Platform,
      isThread?: boolean,
    ) => {
      await generatePosts({
        availablePlatforms,
        count,
        getCredentialForPlatform: getCredentialForCurrentPlatform,
        getPostsService,
        isThread,
        onGeneratingChange: setIsGenerating,
        onRefresh: async () => {
          await findAllPosts();
        },
        platform,
        prompt,
        selectedPlatform,
      });
    },
    [
      platform,
      availablePlatforms,
      getCredentialForCurrentPlatform,
      getPostsService,
      findAllPosts,
    ],
  );

  const handlePlatformChange = useCallback(
    (newPlatform: Platform | 'all') => {
      const params = new URLSearchParams(searchParamsString);

      if (newPlatform === 'all') {
        params.delete('platform');
      } else {
        params.set('platform', newPlatform);
      }

      params.delete('page');

      const queryString = params.toString();
      const newUrl = queryString ? `${pathname}?${queryString}` : pathname;

      router.replace(newUrl, { scroll: false });
    },
    [pathname, router, searchParamsString],
  );

  const handlePageChange = useCallback(
    (page: number) => {
      const params = new URLSearchParams(searchParamsString);
      if (page <= 1) {
        params.delete('page');
      } else {
        params.set('page', String(page));
      }
      const queryString = params.toString();
      router.replace(queryString ? `${pathname}?${queryString}` : pathname, {
        scroll: false,
      });
    },
    [pathname, router, searchParamsString],
  );

  const handlePublicationStateChange = useCallback(
    (nextView: PublishingPostsView) => {
      const params = new URLSearchParams(searchParamsString);
      params.delete('page');
      params.delete(PUBLISHING_POSTS_QUERY_KEYS.PUBLICATION_STATE);
      params.delete(PUBLISHING_POSTS_QUERY_KEYS.STATUS);

      if (nextView === 'posted' || nextView === 'not-posted') {
        params.set(PUBLISHING_POSTS_QUERY_KEYS.PUBLICATION_STATE, nextView);
      } else {
        params.set(PUBLISHING_POSTS_QUERY_KEYS.STATUS, nextView);
      }

      const queryString = params.toString();
      const destination = queryString
        ? `${APP_ROUTES.PUBLISHING.POSTS}?${queryString}`
        : APP_ROUTES.PUBLISHING.POSTS;

      router.replace(href(destination), { scroll: false });
    },
    [href, router, searchParamsString],
  );

  return {
    isError: Boolean(postsError),
    actions,
    adminBrand,
    adminOrg,
    availablePlatforms,
    browserTimezone,
    columns,
    currentPage,
    filterSearch,
    filterSort,
    filters,
    findAllPosts,
    handleFiltersChange,
    handleSearchChange,
    handleGenerate,
    handleOpenPostDetail,
    handlePageChange,
    handlePlatformChange,
    handlePublicationStateChange,
    handlePostEvaluated,
    isGenerating,
    isLoading,
    pagination,
    platform,
    postPresets,
    posts,
    primaryCardAction,
    publicationState,
    scope,
    secondaryCardActions,
    selectedPostId,
    setFiltersNode,
    setSelectedPostId,
    setViewToggleNode,
    setViewType,
    sortOptions,
    status,
    viewType,
  };
}
