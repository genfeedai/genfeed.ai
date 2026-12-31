'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  ActionOrigin,
  IngredientCategory,
  PageScope,
} from '@genfeedai/contracts';
import type { IActivity } from '@genfeedai/contracts/interfaces';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  type GenerationReadyKind,
  showGenerationReadyToast,
} from '@/components/shell/GenerationReadyToast';
import {
  getGenerationActivityHref,
  getGenerationActivityStatus,
  getLibraryAssetsHref,
  isActiveGenerationActivity,
  mergeGenerationActivities,
} from '@/components/shell/generation-activity.utils';
import {
  addUnseenGenerations,
  clearUnseenGenerations,
} from '@/components/shell/generation-unseen.store';
import {
  getActivityDescription,
  getActivityIngredientPreviewUrl,
  getActivityMediaPreviewUrl,
  getActivityResultType,
  isBackgroundTask,
} from '@/features/activities/activities-list.utils';
import { useActivities } from '@/hooks/data/activities/use-activities/use-activities';
import { useActivityMessageFormatter } from '@/hooks/i18n/useActivityMessageFormatter';
import {
  FOREGROUND_MIN_AWAY_MS,
  onForeground,
} from '@/hooks/utils/on-foreground/on-foreground';

const LIVE_ACTIVITY_LIMIT = 50;
const EMPTY_ACTIVITIES: IActivity[] = [];
export const ACTIVITY_RECONCILE_MS = 15_000;
/** A connect-time reconcile skips activity reads newer than this. */
const ACTIVITY_CONNECT_FRESH_MS = 5_000;
/** A socket update is read this soon, together with the ones right behind it. */
const ACTIVITY_REFRESH_DELAY_MS = 150;
/**
 * The least time between two socket-driven reads. Scheduled jobs start together
 * and send updates for many seconds; without this each open tab re-read the
 * list several times a second for as long as that lasted.
 */
export const ACTIVITY_REFRESH_GAP_MS = 3_000;
const REFRESH_EVENTS = [
  'background-task-update',
  'ingredient-status',
  'article-status',
  'publication-status',
  'workflow-status',
  'asset-status',
  'training-status',
];

/**
 * Toasts the signed-in user's own generation completions and failures. The
 * bell shows alerts only (#5197); the full history lives on the activities
 * pages. This hook reads one scoped activity feed refreshed by socket events
 * and foreground transitions, and polls only while a generation is running or
 * the socket is down and the tab is visible.
 */
export function useGenerationToasts(): void {
  const { organizationId, isReady: scopeReady } = useCollectionScope();
  const { userId, isSignedIn } = useAuthIdentity();
  const { brands } = useBrand();
  const { orgSlug } = useOrgUrl();
  const router = useRouter();
  const formatter = useActivityMessageFormatter();
  const translateActivity = useTranslations('common.activity');
  const client = useQueryClient();
  const { isReady, subscribe, connectionState } = useSocketManager();
  const activity = useActivities({
    limit: LIVE_ACTIVITY_LIMIT,
    sort: 'updatedAt: -1',
    scope: PageScope.ORGANIZATION,
    autoLoad: scopeReady && isSignedIn,
  });
  const seen = useRef<{
    scope: string;
    statuses: Map<string, string>;
    initialized: boolean;
    since: number;
  }>({ scope: '', statuses: new Map(), initialized: false, since: Date.now() });
  const lastRefreshAt = useRef(0);
  const isRefreshPending = useRef(false);
  const scopedActivities = useMemo(
    () =>
      mergeGenerationActivities(
        activity.filteredActivities,
        EMPTY_ACTIVITIES,
        organizationId,
      ),
    [activity.filteredActivities, organizationId],
  );
  const scopeKey = `${userId ?? ''}:${organizationId}`;
  const activeCount = useMemo(
    () => scopedActivities.filter(isActiveGenerationActivity).length,
    [scopedActivities],
  );

  const isActivityScopeReady =
    scopeReady && isSignedIn && Boolean(userId) && Boolean(organizationId);
  const isScopedActivityQuery = useCallback(
    (queryKey: readonly unknown[]) =>
      queryKey[0] === 'activities' &&
      queryKey.includes(organizationId) &&
      queryKey.includes(userId),
    [organizationId, userId],
  );

  // use-effect-audit: ignore interval timer outside React
  useEffect(() => {
    if (!isActivityScopeReady) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      lastRefreshAt.current = Date.now();
      isRefreshPending.current = false;
      void client.invalidateQueries(
        { predicate: (query) => isScopedActivityQuery(query.queryKey) },
        // A read already in flight is current: never cancel and re-send it.
        { cancelRefetch: false },
      );
    };
    // Socket payloads only trigger authenticated reads; they never become UI data.
    const scheduleRefresh = () => {
      if (timer) return;
      isRefreshPending.current = true;
      const gapLeft =
        lastRefreshAt.current + ACTIVITY_REFRESH_GAP_MS - Date.now();
      timer = setTimeout(
        () => {
          timer = undefined;
          refresh();
        },
        Math.max(ACTIVITY_REFRESH_DELAY_MS, gapLeft),
      );
    };
    // This effect re-runs when the running count changes; an update that was
    // still waiting for its read must not get lost with the old timer.
    if (isRefreshPending.current) scheduleRefresh();
    const disposers = isReady
      ? REFRESH_EVENTS.map((event) => subscribe(event, scheduleRefresh))
      : [];
    // Mounted on every page: reconcile on a timer only while something is
    // running or the socket cannot deliver updates, and pause completely while
    // the tab is hidden; focus, visibility, and socket events still refresh on
    // demand.
    const needsPolling = activeCount > 0 || connectionState !== 'connected';
    const syncPolling = () => {
      const shouldPoll = needsPolling && document.visibilityState !== 'hidden';
      if (shouldPoll && !interval) {
        interval = setInterval(refresh, ACTIVITY_RECONCILE_MS);
      } else if (!shouldPoll && interval) {
        clearInterval(interval);
        interval = undefined;
      }
    };
    syncPolling();
    document.addEventListener('visibilitychange', syncPolling);
    const disposeForeground = onForeground(refresh, {
      minAwayMs: FOREGROUND_MIN_AWAY_MS,
    });
    return () => {
      if (timer) clearTimeout(timer);
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', syncPolling);
      for (const dispose of disposers) dispose();
      disposeForeground();
    };
  }, [
    activeCount,
    client,
    connectionState,
    isActivityScopeReady,
    isReady,
    isScopedActivityQuery,
    subscribe,
  ]);

  // Catch up on events missed while the socket was down, once per (re)connect.
  // Not part of the effect above: that one re-runs whenever the active count
  // changes, which would re-read the list on every status change. Reads
  // fetched moments ago (the mount reads) are already current.
  // use-effect-audit: ignore invalidates cached queries when the socket reconnects
  useEffect(() => {
    if (!isActivityScopeReady || connectionState !== 'connected') return;
    void client.invalidateQueries(
      {
        predicate: (query) =>
          isScopedActivityQuery(query.queryKey) &&
          Date.now() - query.state.dataUpdatedAt > ACTIVITY_CONNECT_FRESH_MS,
      },
      { cancelRefetch: false },
    );
  }, [client, connectionState, isActivityScopeReady, isScopedActivityQuery]);

  // use-effect-audit: ignore raises a notification when a background task changes status
  useEffect(() => {
    if (seen.current.scope !== scopeKey)
      seen.current = {
        scope: scopeKey,
        statuses: new Map(),
        initialized: false,
        since: Date.now(),
      };
    if (activity.isLoading || activity.isError) return;
    const baseline = !seen.current.initialized;
    for (const item of scopedActivities) {
      if (item.organizationId !== organizationId || !isBackgroundTask(item))
        continue;
      const status = getGenerationActivityStatus(item);
      const previous = seen.current.statuses.get(item.id);
      seen.current.statuses.set(item.id, status);
      if (
        baseline ||
        previous === status ||
        (!previous &&
          Date.parse(item.updatedAt || item.createdAt) < seen.current.since) ||
        (item.userId ?? item.user?.id) !== userId
      )
        continue;
      if (status !== 'ready' && status !== 'failed') continue;
      const destination = getGenerationActivityHref(item, {
        organizationId,
        orgSlug,
        brands,
      });
      const resultType = getActivityResultType(item);
      const kind: GenerationReadyKind | null =
        resultType === IngredientCategory.IMAGE
          ? 'image'
          : resultType === IngredientCategory.VIDEO
            ? 'video'
            : null;
      if (status === 'ready' && kind) {
        // Something to look at: the Library dot lights up, and the picture
        // toast carries the result (a burst folds into one card).
        addUnseenGenerations(1);
        const thumbnail = getActivityMediaPreviewUrl(item, {
          getPreviewUrl: getActivityIngredientPreviewUrl,
          resultType,
          status: 'completed',
        });
        if (thumbnail) {
          const subtitle =
            item.origin === ActionOrigin.MCP
              ? translateActivity('generationReady.startedOverMcp')
              : (item.brandLabel ?? '');
          const libraryHref = getLibraryAssetsHref({
            brandId: item.brandId,
            brands,
            orgSlug,
          });
          showGenerationReadyToast({
            describe: (count) => ({
              dismiss: translateActivity('generationReady.dismiss'),
              open: translateActivity('generationReady.open'),
              subtitle: count > 1 ? '' : subtitle,
              title: translateActivity(`generationReady.${kind}Title`, {
                count,
              }),
            }),
            kind,
            onOpen: (count) => {
              const target =
                count > 1 ? libraryHref : (destination ?? libraryHref);
              clearUnseenGenerations();
              if (target) router.push(target);
            },
            thumbnail,
          });
          continue;
        }
      }
      const options = destination
        ? {
            actionLabel: translateActivity('view'),
            onAction: () => router.push(destination),
          }
        : undefined;
      const notifications = NotificationsService.getInstance();
      const title = getActivityDescription(item, formatter);
      if (status === 'ready') notifications.success(title, options);
      else notifications.warning(title, options);
    }
    seen.current.initialized = true;
  }, [
    scopedActivities,
    activity.isError,
    activity.isLoading,
    brands,
    formatter,
    organizationId,
    orgSlug,
    router,
    scopeKey,
    translateActivity,
    userId,
  ]);
}
