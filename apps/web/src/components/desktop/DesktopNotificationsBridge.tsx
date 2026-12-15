'use client';

import { getActivityMessageDescriptor } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  DesktopTraySyncStatus,
  IGenfeedDesktopBridge,
} from '@genfeedai/contracts/desktop';
import type { INotificationInboxItem } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useNotificationInbox } from '@/components/shell/use-notification-inbox';
import { useOverviewBootstrap } from '@/hooks/data/overview/use-overview-bootstrap';
import { useActivityMessageFormatter } from '@/hooks/i18n/useActivityMessageFormatter';
import { getDesktopBridge } from '@/lib/desktop/runtime';

function getNullSnapshot(): null {
  return null;
}

function toTraySyncStatus(connectionState: string): DesktopTraySyncStatus {
  if (connectionState === 'connected') return 'connected';
  if (connectionState === 'connecting' || connectionState === 'reconnecting') {
    return 'reconnecting';
  }
  return 'offline';
}

function readNotificationBody(
  item: INotificationInboxItem,
  fallbackBody: string,
): string {
  if (item.failure) {
    return [item.failure.summary, item.failure.recovery]
      .filter(Boolean)
      .join(' ');
  }
  const activityValue = item.activity?.value?.trim();
  if (
    activityValue &&
    !activityValue.startsWith('{') &&
    !activityValue.startsWith('[')
  ) {
    return activityValue;
  }
  return item.sourceLabel?.trim() || fallbackBody;
}

function DesktopNotificationsBridgeActive({
  bridge,
}: {
  readonly bridge: IGenfeedDesktopBridge;
}) {
  const router = useRouter();
  const translate = useTranslations('common.notificationInbox');
  const formatActivity = useActivityMessageFormatter();
  const { orgSlug } = useOrgUrl();
  const { connectionState } = useSocketManager();
  const { history } = useNotificationInbox(true);
  const overview = useOverviewBootstrap({ revalidateOnMount: true });
  const seenIdsRef = useRef<Set<string> | null>(null);

  const approvalsHref = orgSlug
    ? `/${orgSlug}/~/publishing/approvals`
    : APP_ROUTES.PUBLISHING.APPROVALS;
  const syncStatus = toTraySyncStatus(connectionState);
  const pendingApprovalsCount = overview.reviewInbox.pendingCount;

  const subscribeOpenRoute = useCallback(
    () =>
      bridge.notifications.onOpenRoute?.((href) => {
        if (href.startsWith('/') && !href.startsWith('//')) {
          router.push(href);
        }
      }) ?? (() => undefined),
    [bridge, router],
  );
  useSyncExternalStore(subscribeOpenRoute, getNullSnapshot, getNullSnapshot);

  useQuery({
    gcTime: 0,
    queryFn: async () => {
      await bridge.notifications.updateTrayStatus?.({
        approvalsHref,
        pendingApprovalsCount,
        syncStatus,
      });
      return true;
    },
    queryKey: [
      'desktop',
      'tray-status',
      approvalsHref,
      pendingApprovalsCount,
      syncStatus,
    ],
    staleTime: Number.POSITIVE_INFINITY,
  });

  const firstPageItems = history.data?.pages[0]?.items;
  const firstPageSignature = firstPageItems
    ? firstPageItems.map((item) => `${item.id}:${item.readAt ?? ''}`).join('|')
    : null;

  useQuery({
    enabled: firstPageItems !== undefined,
    gcTime: 0,
    queryFn: async () => {
      if (!firstPageItems) {
        return 0;
      }
      if (seenIdsRef.current === null) {
        seenIdsRef.current = new Set(firstPageItems.map((item) => item.id));
        return 0;
      }
      let dispatched = 0;
      for (const item of firstPageItems) {
        if (seenIdsRef.current.has(item.id)) {
          continue;
        }
        seenIdsRef.current.add(item.id);
        if (item.readAt) {
          continue;
        }
        const title =
          item.failure?.title ??
          (item.activity
            ? formatActivity(getActivityMessageDescriptor(item.activity.key))
            : translate(item.outcome === 'completed' ? 'completed' : 'failed'));
        const body = readNotificationBody(
          item,
          translate(
            item.outcome === 'completed'
              ? 'descriptions.completed'
              : 'descriptions.failed',
          ),
        );
        await bridge.notifications.notify(title, body, {
          href: item.sourceHref ?? approvalsHref,
        });
        dispatched += 1;
      }
      return dispatched;
    },
    queryKey: ['desktop', 'inbox-notify', firstPageSignature, approvalsHref],
    staleTime: Number.POSITIVE_INFINITY,
  });

  return null;
}

/**
 * Bridges web notification inbox and review counts to Electron's native OS
 * notification API and tray menu. Renders nothing and does zero work outside
 * Electron.
 */
export default function DesktopNotificationsBridge() {
  const bridge = getDesktopBridge();
  if (!bridge) {
    return null;
  }
  return <DesktopNotificationsBridgeActive bridge={bridge} />;
}
