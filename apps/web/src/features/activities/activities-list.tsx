'use client';

import {
  ActivityKey,
  ButtonSize,
  ButtonVariant,
  formatActivityMessage,
  type IngredientCategory,
  isPlatform,
  PageScope,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  isBrandOnlyConnectorsPath,
} from '@genfeedai/contracts/constants';
import type { IActivity, IIngredient } from '@genfeedai/contracts/interfaces';
import { getPostsPlatformLabel } from '@helpers/content/posts.helper';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableAction } from '@props/ui/display/table.props';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import AppTable from '@ui/display/table/Table';
import TableGroupHeading from '@ui/display/table/TableGroupHeading';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Button } from '@ui/primitives/button';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@ui/primitives/hover-card';
import { ArrowUpRight, ClipboardList, ExternalLink, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { useIsHrefAvailable } from '@/components/shell/use-available-rail-apps';
import type { ActivitiesListProps } from '@/features/activities/props/activities.props';
import { useActivities } from '@/hooks/data/activities/use-activities/use-activities';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';

import {
  formatActivityClock,
  formatActivityDayHeading,
  getActivityCreditsDelta,
  getActivityDayKey,
  getActivityDescription,
  getActivityDestinationPath,
  getActivityDetailText,
  getActivityIngredientPreviewUrl,
  getActivityLifecycleText,
  getActivityResultType,
  getActivityRunDuration,
  getActivityStatus,
  getBackgroundTaskStatus,
  getPostGroupLink,
  getPostTrail,
  isBackgroundTask,
  parseActivityValue,
  parsePostActivityValue,
} from './activities-list.utils';
import ActivityDetailPanel from './components/ActivityDetailPanel';
import ActivityPostPreviewCard from './components/ActivityPostPreviewCard';
import ActivityStatusCell from './components/ActivityStatusCell';
import ActivityThumbnailCell from './components/ActivityThumbnailCell';

/** The live post behind a published-post activity, when it carries one. */
function getPublishedPostLink(activity: IActivity) {
  if (activity.postGroup) {
    return getPostGroupLink(activity);
  }
  if (activity.key !== ActivityKey.POST_PUBLISHED || !activity.value) {
    return undefined;
  }
  const postInfo = parsePostActivityValue(activity.value);
  return postInfo?.url && postInfo.platform
    ? { platform: postInfo.platform, url: postInfo.url }
    : undefined;
}

/** "Instagram @account", the network and the account a post went to. */
function getPostAccountText(activity: IActivity): string | undefined {
  const { preview } = activity;
  if (!preview) return undefined;
  const platform = isPlatform(preview.platform)
    ? getPostsPlatformLabel(preview.platform)
    : preview.platform;
  return [platform, preview.authorHandle ? `@${preview.authorHandle}` : '']
    .filter(Boolean)
    .join(' ');
}

export default function ActivitiesList({
  activityMessageFormatter = formatActivityMessage,
  scope,
}: ActivitiesListProps) {
  const translate = useTranslations('pages.activities');
  const translateGenerationFailure = useTranslations(
    'common.notificationInbox.generationFailureReasons',
  );
  const searchParams = useSearchParams();
  const page = parseInt(searchParams.get('page') || '1', 10);
  const { search, setSearch } = useAdminSearchParam();

  const {
    isLoading,
    isError,
    isRefreshing,
    refresh,
    filteredActivities,
    pageTotals,
    markActivitiesAsRead,
    toggleActivityRead,
  } = useActivities({ limit: 20, page, scope, search });

  const { href, orgHref } = useOrgUrl();
  const { openIngredientSidebar } = useIngredientSidebar();
  const [selectedActivityIds, setSelectedActivityIds] = useState<string[]>([]);
  const [isMarkingRead, setIsMarkingRead] = useState(false);

  // An operator cannot open another account's pages, so in the admin an
  // activity never links into the account: the sidebar is its only detail.
  const isAdminScope = scope === PageScope.SUPERADMIN;

  // Helper to get preview URL from populated ingredient
  const getPreviewUrl = getActivityIngredientPreviewUrl;

  const handleViewIngredient = useCallback(
    (ingredient: unknown) => {
      if (ingredient) {
        openIngredientSidebar(ingredient as IIngredient);
      }
    },
    [openIngredientSidebar],
  );

  // Connectors is organization scope, except Socials, a brand's own accounts;
  // every other destination is a brand page.
  const resolveDestinationHref = useCallback(
    (path: string): string =>
      path.startsWith(APP_ROUTES.CONNECTORS.ROOT) &&
      !isBrandOnlyConnectorsPath(path)
        ? orgHref(path)
        : href(path),
    [href, orgHref],
  );

  const isHrefAvailable = useIsHrefAvailable();
  const getActivityHref = useCallback(
    (activity: IActivity): string | undefined => {
      if (isAdminScope) {
        return undefined;
      }
      const path = getActivityDestinationPath(activity);
      if (!path || !isHrefAvailable(path)) {
        return undefined;
      }
      return resolveDestinationHref(path);
    },
    [isAdminScope, isHrefAvailable, resolveDestinationHref],
  );

  // The remix a breakout offer asks for opens on the Posts analytics page,
  // the same place the notification's "Remix it" goes.
  const getActivityRemixHref = useCallback(
    (activity: IActivity): string | undefined => {
      const remixQuery = activity.preview?.remixQuery;
      if (
        isAdminScope ||
        !remixQuery ||
        !isHrefAvailable(APP_ROUTES.ANALYTICS.POSTS)
      ) {
        return undefined;
      }
      return `${resolveDestinationHref(APP_ROUTES.ANALYTICS.POSTS)}?${remixQuery}`;
    },
    [isAdminScope, isHrefAvailable, resolveDestinationHref],
  );

  const columns = useMemo(
    () => [
      {
        className: 'w-8 pr-0',
        header: '',
        key: 'unread',
        sortable: false,
        // Same unread dot as the notification inbox: it is the mark-as-read
        // button, and read rows show nothing.
        render: (a: IActivity) =>
          a.isRead ? null : (
            // ui-guard-allow:table-action -- unread dot is the row's mark-as-read control, matching the notification inbox
            <Button
              ariaLabel={translate('markRead')}
              onClick={() => toggleActivityRead(a.id)}
              size={ButtonSize.ICON}
              title={translate('markRead')}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <span className="size-1.5 rounded-full bg-info">
                <span className="sr-only">{translate('unread')}</span>
              </span>
            </Button>
          ),
      },
      {
        header: translate('columnWhen'),
        key: 'when',
        sortable: false,
        className: 'w-20',
        render: (a: IActivity) => formatActivityClock(a.createdAt),
        // The day heading above already says when; only a run's length adds to it.
        subtext: (a: IActivity) => {
          const duration = getActivityRunDuration(a);
          return duration ? `ran ${duration}` : '';
        },
      },
      ...(isAdminScope
        ? [
            {
              header: translate('columnOrganization'),
              key: 'organization',
              sortable: false,
              render: (a: IActivity) => a.organizationLabel ?? '—',
            },
          ]
        : []),
      {
        header: translate('columnDescription'),
        key: 'label',
        sortable: false,
        render: (a: IActivity) => {
          const description = getActivityDescription(
            a,
            activityMessageFormatter,
          );
          const destination = getActivityHref(a);
          // The name opens the destination; a click anywhere else on the row
          // opens the sidebar.
          const title = destination ? (
            <Link
              aria-label={description}
              className="hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              href={destination}
            >
              {description}
            </Link>
          ) : (
            description
          );
          const parsed = parseActivityValue(a.value);
          const resultId = parsed?.resultId as string | undefined;
          return (
            <span className="flex items-center gap-3">
              <ActivityThumbnailCell
                activity={a}
                getPreviewUrl={getPreviewUrl}
                onViewIngredient={handleViewIngredient}
                parsedMediaUrl={
                  typeof parsed?.mediaUrl === 'string'
                    ? parsed.mediaUrl
                    : undefined
                }
                resultId={resultId}
                resultType={
                  (parsed?.resultType as IngredientCategory) ||
                  getActivityResultType(a)
                }
                status={getBackgroundTaskStatus(a.key)}
                isBackgroundTask={isBackgroundTask(a)}
              />
              {a.preview ? (
                <HoverCard closeDelay={80} openDelay={250}>
                  <HoverCardTrigger asChild>
                    <span>{title}</span>
                  </HoverCardTrigger>
                  <HoverCardContent
                    align="start"
                    className="w-[26rem] p-0"
                    side="right"
                  >
                    <ActivityPostPreviewCard
                      preview={a.preview}
                      remixHref={getActivityRemixHref(a)}
                    />
                  </HoverCardContent>
                </HoverCard>
              ) : (
                <span>{title}</span>
              )}
            </span>
          );
        },
        subtext: (a: IActivity) =>
          a.postGroup
            ? [getPostAccountText(a), getPostTrail(a), a.postGroup.error]
                .filter(Boolean)
                .join(' · ')
            : [
                getActivityLifecycleText(a),
                getActivityDetailText(a, translateGenerationFailure),
              ]
                .filter(Boolean)
                .join(' · '),
      },
      {
        header: translate('columnStatus'),
        key: 'status',
        sortable: false,
        render: (a: IActivity) => {
          const status = getActivityStatus(a);
          return <ActivityStatusCell status={status} />;
        },
      },
      {
        className: 'w-24',
        header: translate('columnCredits'),
        key: 'cost',
        sortable: false,
        render: (a: IActivity) => (
          <span className="text-sm text-foreground/70">
            {getActivityCreditsDelta(a) ?? '—'}
          </span>
        ),
      },
    ],
    [
      activityMessageFormatter,
      getActivityHref,
      getActivityRemixHref,
      handleViewIngredient,
      isAdminScope,
      toggleActivityRead,
      translate,
      translateGenerationFailure,
    ],
  );

  const actions: TableAction<IActivity>[] = useMemo(
    () => [
      {
        // Published posts open on the network they went out to.
        href: (a: IActivity) => getPublishedPostLink(a)?.url,
        icon: (a: IActivity) => {
          const platform = getPublishedPostLink(a)?.platform;
          return (
            (platform ? getPlatformIcon(platform, 'size-4') : null) ?? (
              <ExternalLink className="size-4" />
            )
          );
        },
        isExternal: true,
        tooltip: (a: IActivity) => {
          const platform = getPublishedPostLink(a)?.platform;
          return platform
            ? `View on ${getPostsPlatformLabel(platform)}`
            : 'View post';
        },
      },
      ...(isAdminScope
        ? []
        : [
            {
              href: (a: IActivity) => {
                if (getPublishedPostLink(a)) {
                  return undefined;
                }
                const path = getActivityDestinationPath(a);
                return path ? resolveDestinationHref(path) : undefined;
              },
              icon: <ArrowUpRight className="size-4" />,
              tooltip: (a: IActivity) =>
                `Open ${getActivityDescription(a, activityMessageFormatter)}`,
            },
          ]),
    ],
    [activityMessageFormatter, isAdminScope, resolveDestinationHref],
  );

  const handleBulkMarkAsRead = useCallback(async () => {
    if (isMarkingRead) return;
    setIsMarkingRead(true);
    try {
      if (selectedActivityIds.length) {
        await markActivitiesAsRead(selectedActivityIds);
      } else {
        await markActivitiesAsRead();
      }
      setSelectedActivityIds([]);
    } finally {
      setIsMarkingRead(false);
    }
  }, [markActivitiesAsRead, selectedActivityIds, isMarkingRead]);

  const hasSelectedActivities = selectedActivityIds.length > 0;
  const hasUnreadActivities = useMemo(
    () => filteredActivities.some((activity) => !activity.isRead),
    [filteredActivities],
  );

  const bulkReadLabel = hasSelectedActivities
    ? `Mark ${selectedActivityIds.length} as Read`
    : 'Mark All Read';

  const rowSidebar = useMemo(
    () => ({
      getId: (activity: IActivity) => activity.id,
      getSubtitle: (activity: IActivity) =>
        getActivityLifecycleText(activity) ?? activity.key,
      getTitle: (activity: IActivity) =>
        getActivityDescription(activity, activityMessageFormatter),
      kind: 'activity' as const,
      render: (activity: IActivity) => (
        <ActivityDetailPanel
          activity={activity}
          onToggleRead={toggleActivityRead}
          openHref={getActivityHref(activity)}
          remixHref={getActivityRemixHref(activity)}
        />
      ),
    }),
    [
      activityMessageFormatter,
      getActivityHref,
      getActivityRemixHref,
      toggleActivityRead,
    ],
  );

  const getRowKey = useCallback((a: IActivity) => a.id, []);
  const getGroupHeading = useCallback((a: IActivity) => {
    const dayKey = getActivityDayKey(a.createdAt);
    return {
      content: (
        <TableGroupHeading>
          {formatActivityDayHeading(dayKey)}
        </TableGroupHeading>
      ),
      key: dayKey,
    };
  }, []);
  const getItemId = useCallback((a: IActivity) => a.id, []);
  const getRowClassName = useCallback(
    (a: IActivity) => (a.isRead ? 'opacity-50' : ''),
    [],
  );

  // Selection state and its bulk action live in the subbar, not in a second
  // bar above the table.
  const headerActions = useMemo(
    () => (
      <div className="flex shrink-0 items-center gap-2">
        {hasSelectedActivities ? (
          <div
            role="status"
            className="flex items-center gap-1 text-xs text-muted-foreground"
          >
            <span>
              {translate('selected', { count: selectedActivityIds.length })}
            </span>
            <Button
              variant={ButtonVariant.GHOST}
              size={ButtonSize.ICON}
              className="size-6"
              ariaLabel={translate('clearSelection')}
              onClick={() => setSelectedActivityIds([])}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        ) : null}
        <Button
          label={bulkReadLabel}
          onClick={handleBulkMarkAsRead}
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.SM}
          isDisabled={
            isRefreshing ||
            isMarkingRead ||
            (!hasSelectedActivities && !hasUnreadActivities)
          }
        />
      </div>
    ),
    [
      bulkReadLabel,
      handleBulkMarkAsRead,
      hasSelectedActivities,
      hasUnreadActivities,
      isRefreshing,
      isMarkingRead,
      selectedActivityIds.length,
      translate,
    ],
  );

  const content = (
    <>
      <AppTable<IActivity>
        error={
          isError
            ? {
                title: translate('loadError'),
                onRetry: () => refresh(),
              }
            : undefined
        }
        items={filteredActivities}
        isLoading={isLoading}
        columns={columns}
        actions={actions}
        getRowKey={getRowKey}
        getRowClassName={getRowClassName}
        getGroupHeading={getGroupHeading}
        hideHeader
        emptyLabel={translate('empty')}
        selectable={true}
        selectedIds={selectedActivityIds}
        onSelectionChange={setSelectedActivityIds}
        getItemId={getItemId}
        rowSidebar={rowSidebar}
      />

      <div className="mt-4">
        <AutoPagination showTotal totalLabel="activities" totals={pageTotals} />
      </div>
    </>
  );

  const searchField = (
    <SearchField
      ariaLabel={translate('search')}
      onSearch={setSearch}
      placeholder={translate('search')}
      value={search}
    />
  );

  if (isAdminScope) {
    return (
      <AdminPageShell
        title={translate('title')}
        icon={ClipboardList}
        search={searchField}
        onRefresh={() => void refresh()}
        isRefreshing={isRefreshing}
        primaryAction={headerActions}
      >
        {content}
      </AdminPageShell>
    );
  }

  return (
    <Container
      label={translate('title')}
      icon={ClipboardList}
      titleVisibility="sr-only"
      leading={searchField}
      refresh={<ButtonRefresh onClick={refresh} isRefreshing={isRefreshing} />}
      right={<SubbarControls primaryAction={headerActions} />}
    >
      {content}
    </Container>
  );
}
