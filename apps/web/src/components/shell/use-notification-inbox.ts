import type { INotificationInboxPage } from '@genfeedai/contracts/interfaces';
import { MarketplacePurchasesService } from '@genfeedai/services/billing/marketplace-purchases.service';
import { UsersService } from '@genfeedai/services/organization/users.service';
import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  FOREGROUND_MIN_AWAY_MS,
  onForeground,
} from '@/hooks/utils/on-foreground/on-foreground';

/** Root query key of the bell; invalidating it refreshes count and history. */
export const NOTIFICATION_INBOX_QUERY_KEY = 'notification-inbox';
/** The server's "your inbox changed" socket event (payload names the org). */
export const NOTIFICATION_INBOX_EVENT = 'notification-inbox';
/** Reconcile interval, used only while the socket cannot deliver updates. */
const NOTIFICATION_INBOX_RECONCILE_MS = 15_000;

export function useNotificationInbox(open: boolean) {
  const { organizationId, isReady } = useCollectionScope();
  const { userId, isSignedIn } = useAuthIdentity();
  const getService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );
  const getPurchases = useAuthedService((token: string) =>
    MarketplacePurchasesService.getInstance(token),
  );
  const client = useQueryClient();
  const {
    isReady: isSocketReady,
    subscribe,
    connectionState,
  } = useSocketManager();
  const key = [NOTIFICATION_INBOX_QUERY_KEY, userId, organizationId];
  const enabled = isReady && isSignedIn && Boolean(organizationId);
  // use-effect-audit: ignore interval timer outside React
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      void client.invalidateQueries(
        { queryKey: [NOTIFICATION_INBOX_QUERY_KEY, userId, organizationId] },
        // A request already in flight is current: never cancel and re-send it.
        { cancelRefetch: false },
      );
    };
    const reconcileVisible = () => {
      if (document.visibilityState !== 'hidden') refresh();
    };
    // The event payload only names the organization; it never becomes UI
    // data. Another organization's refresh is ignored.
    const dispose = isSocketReady
      ? subscribe(NOTIFICATION_INBOX_EVENT, (payload: unknown) => {
          const target =
            typeof payload === 'object' && payload !== null
              ? Reflect.get(payload, 'organizationId')
              : undefined;
          if (target === undefined || target === organizationId) refresh();
        })
      : undefined;
    const interval =
      connectionState === 'connected'
        ? undefined
        : setInterval(reconcileVisible, NOTIFICATION_INBOX_RECONCILE_MS);
    const disposeForeground = onForeground(refresh, {
      minAwayMs: FOREGROUND_MIN_AWAY_MS,
    });
    return () => {
      dispose?.();
      if (interval) clearInterval(interval);
      disposeForeground();
    };
  }, [
    client,
    connectionState,
    enabled,
    isSocketReady,
    organizationId,
    subscribe,
    userId,
  ]);
  const count = useQuery({
    queryKey: [...key, 'count'],
    enabled,
    queryFn: async ({ signal }) =>
      (await getService()).notificationInboxCount(organizationId, signal),
    // Socket events, focus and the menu opening all invalidate or refetch it,
    // so a remount of the topbar must not fetch a count that is seconds old.
    staleTime: 30_000,
  });
  const refreshCount = count.refetch;
  // use-effect-audit: ignore refetches the count each time the menu opens
  useEffect(() => {
    if (open && enabled) void refreshCount();
  }, [open, enabled, refreshCount]);
  const history = useInfiniteQuery({
    queryKey: [...key, 'history'],
    enabled: enabled && open,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      (await getService()).findNotificationInbox(
        organizationId,
        pageParam,
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 0,
  });
  const read = useMutation({
    mutationKey: key,
    mutationFn: async (ids: string[] | null) =>
      (await getService()).readNotificationInbox(organizationId, ids),
    onSuccess: async (count, ids) => {
      const readAt = new Date().toISOString();
      const selected = ids && new Set(ids);
      await Promise.all([
        updateCachedQueries<InfiniteData<INotificationInboxPage>>(
          client,
          { queryKey: [...key, 'history'] },
          (current) => ({
            ...current,
            pages: current.pages.map((page) => ({
              ...page,
              items: page.items.map((item) =>
                item.readAt || (selected && !selected.has(item.id))
                  ? item
                  : { ...item, readAt },
              ),
            })),
          }),
        ),
        client.cancelQueries({ queryKey: [...key, 'count'] }),
      ]);
      client.setQueryData([...key, 'count'], count);
    },
  });
  const decision = useMutation({
    mutationKey: [...key, 'marketplace'],
    retry: false,
    mutationFn: async ({
      id,
      action,
    }: {
      id: string;
      action: 'buy' | 'decline';
    }) => (await getPurchases()).decide(organizationId, id, action),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  return { count, history, read, organizationId, decision };
}
