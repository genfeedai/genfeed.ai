'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  ActivityKey,
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
  getActivityMessageDescriptor,
  parseActivityKey,
} from '@genfeedai/contracts';
import type { INotificationInboxItem } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { normalizeOperationError } from '@genfeedai/services/core/operation-error';
import { classifyGenerationFailure } from '@genfeedai/utils/media/generation-failure.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import DateText from '@ui/time/DateText';
import { SHELL_PANEL_HEADER_CLASS } from '@ui-constants/shell-chrome.constant';
import {
  CircleAlert,
  CircleCheck,
  History,
  Info,
  MessageCircleReply,
  Repeat2,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { getLibraryAssetsHref } from '@/components/shell/generation-activity.utils';
import { useInboxGenerationPreviews } from '@/components/shell/use-inbox-generation-previews';
import { useNotificationInbox } from '@/components/shell/use-notification-inbox';
import { useActivityMessageFormatter } from '@/hooks/i18n/useActivityMessageFormatter';

const LISTING_SLUG = /^[a-z0-9-]+\/[a-z0-9-]+$/;

function alertIcon(item: INotificationInboxItem): ReactNode {
  if (item.socialReply) {
    return (
      <MessageCircleReply aria-hidden="true" className="size-4 text-info" />
    );
  }
  const severity =
    item.severity ?? (item.outcome === 'completed' ? 'success' : 'critical');
  if (severity === 'success') {
    return <CircleCheck aria-hidden="true" className="size-4 text-success" />;
  }
  if (severity === 'info') {
    return <Info aria-hidden="true" className="size-4 text-info" />;
  }
  return (
    <CircleAlert
      aria-hidden="true"
      className={
        severity === 'warning'
          ? 'size-4 text-warning'
          : 'size-4 text-destructive'
      }
    />
  );
}

/** A finished image or video: the row shows the picture and opens the Library. */
function isFinishedGeneration(item: INotificationInboxItem): boolean {
  return (
    item.activity?.key === ActivityKey.IMAGE_GENERATED ||
    item.activity?.key === ActivityKey.VIDEO_GENERATED
  );
}

type NotificationInboxPanelProps = {
  /** Only the visible view loads history and refreshes the unread count. */
  readonly isActive: boolean;
  /** Called after a notification's source opens, e.g. to dismiss a sheet. */
  readonly onNavigate?: () => void;
};

/**
 * The notifications view of the side panel. It shows alerts only (#5197): each
 * row is an inbox item the alert policy raised from an activity. The full
 * history lives on the activities pages. The bell in the topbar opens and
 * closes it, so it carries no close control of its own.
 */
export default function NotificationInboxPanel({
  isActive,
  onNavigate,
}: NotificationInboxPanelProps) {
  const translate = useTranslations('common.notificationInbox');
  const formatActivity = useActivityMessageFormatter();
  const { brands } = useBrand();
  const { orgSlug } = useOrgUrl();
  const { count, history, read, decision } = useNotificationInbox(isActive);
  const marketplace = useTranslations('common.notificationInbox.marketplace');
  const errorStatus = decision?.error
    ? normalizeOperationError('marketplace decision', decision.error).status
    : null;
  const decisionError =
    errorStatus === 402
      ? 'short'
      : errorStatus === 412
        ? 'changed'
        : errorStatus === 403
          ? 'access'
          : errorStatus === 400
            ? 'direct'
            : errorStatus === 409
              ? 'handled'
              : 'retry';
  const [showRead, setShowRead] = useState(false);
  const historyLabel = translate(showRead ? 'hideRead' : 'showRead');
  const items =
    history.data?.pages.flatMap((page) =>
      showRead ? page.items : page.items.filter((item) => !item.readAt),
    ) ?? [];
  const previews = useInboxGenerationPreviews(items);
  const unreadCount = count.data?.unreadCount;
  const canLoadMore = history.hasNextPage && (showRead || unreadCount !== 0);
  return (
    <section
      aria-label={translate('title')}
      className="flex min-h-0 flex-1 flex-col"
      hidden={!isActive}
      id="workspace-notifications-panel"
    >
      <div className={SHELL_PANEL_HEADER_CLASS}>
        <h2 className="flex-1 text-sm font-medium">{translate('title')}</h2>
        <Button
          variant={showRead ? ButtonVariant.SECONDARY : ButtonVariant.GHOST}
          size={ButtonSize.ICON}
          withWrapper={false}
          className="size-8 shrink-0"
          ariaLabel={historyLabel}
          title={historyLabel}
          onClick={() => setShowRead((visible) => !visible)}
        >
          <History aria-hidden="true" className="size-4" />
        </Button>
        <Button
          variant={ButtonVariant.GHOST}
          size={ButtonSize.SM}
          withWrapper={false}
          className="shrink-0"
          disabled={read.isPending || !unreadCount}
          onClick={() => read.mutate(null)}
        >
          {translate('readAll')}
        </Button>
      </div>
      <div
        className="scroll-fade-y min-h-0 flex-1 overflow-y-auto text-xs"
        aria-busy={history.isFetching || read.isPending}
      >
        {decision?.isError ? (
          <InlineMessage tone="error">
            {marketplace(decisionError)}
          </InlineMessage>
        ) : decision?.isSuccess ? (
          <InlineMessage tone="muted">
            {marketplace(decision.data)}
          </InlineMessage>
        ) : null}
        {count.isError ? (
          <div role="alert" className="p-3">
            <p>{translate('countError')}</p>
            <Button
              variant={ButtonVariant.GHOST}
              onClick={() => void count.refetch()}
            >
              {translate('retry')}
            </Button>
          </div>
        ) : null}
        {read.isError ? (
          <div role="alert" className="p-3">
            <p>{translate('readError')}</p>
            <Button
              variant={ButtonVariant.GHOST}
              disabled={read.isPending}
              onClick={() => read.mutate(read.variables ?? null)}
            >
              {translate('retry')}
            </Button>
          </div>
        ) : null}
        {history.isLoading ? (
          <p className="p-3" role="status">
            {translate('loading')}
          </p>
        ) : null}
        {history.isError ? (
          <div role="alert" className="p-3">
            <p>{translate('loadError')}</p>
            <Button
              variant={ButtonVariant.GHOST}
              onClick={() =>
                void (history.isFetchNextPageError
                  ? history.fetchNextPage()
                  : history.refetch())
              }
            >
              {translate('retry')}
            </Button>
          </div>
        ) : null}
        {!history.isLoading &&
        !history.isError &&
        !canLoadMore &&
        items.length === 0 ? (
          <p className="p-3">{translate('empty')}</p>
        ) : null}
        <ol className="divide-y divide-border">
          {items.map((item) => {
            const socialReply = item.socialReply ?? null;
            const request = item.marketplaceRequest;
            const canDecide =
              request?.status === 'pending' || request?.status === 'processing';
            const title = request
              ? marketplace(
                  request.status === 'pending' ||
                    request.status === 'processing'
                    ? 'asked'
                    : request.status,
                  {
                    name: request.requester,
                    title: request.title,
                  },
                )
              : (item.failure?.title ??
                (socialReply
                  ? socialReply.accountHandle
                    ? translate('socialReply.titleWithHandle', {
                        count: socialReply.replyCount,
                        handle: socialReply.accountHandle,
                      })
                    : translate('socialReply.title', {
                        count: socialReply.replyCount,
                      })
                  : item.activity
                    ? formatActivity(
                        getActivityMessageDescriptor(item.activity.key),
                      )
                    : translate(
                        item.outcome === 'completed' ? 'completed' : 'failed',
                      )));
            const activityValue = item.activity?.value?.trim();
            const readableActivityValue =
              activityValue &&
              !activityValue.startsWith('{') &&
              !activityValue.startsWith('[')
                ? activityValue
                : undefined;
            const isGenerationFailure =
              item.outcome === 'failed' &&
              item.activity &&
              ['image', 'video', 'music', 'voice', 'audio', 'avatar'].includes(
                parseActivityKey(item.activity.key).subject,
              );
            const generationFailureDescription = isGenerationFailure
              ? translate(
                  `generationFailureReasons.${classifyGenerationFailure(activityValue)}`,
                )
              : undefined;
            const thumbnail =
              item.activity?.entityId && isFinishedGeneration(item)
                ? previews[item.activity.entityId]
                : undefined;
            const href =
              request?.status === 'bought' && LISTING_SLUG.test(request.slug)
                ? `${EnvironmentService.apps.marketplace}/${request.slug}`
                : ((thumbnail
                    ? getLibraryAssetsHref({
                        brandId: item.activity?.brandId,
                        brands,
                        orgSlug,
                      })
                    : null) ?? item.sourceHref);
            const description = request
              ? marketplace(
                  canDecide
                    ? 'cost'
                    : request.status === 'bought'
                      ? 'install'
                      : 'noCharge',
                  {
                    credits: request.credits,
                    name: request.requester,
                    title: request.title,
                  },
                )
              : thumbnail
                ? translate('descriptions.generation')
                : item.failure
                  ? [item.failure.summary, item.failure.recovery]
                      .filter(Boolean)
                      .join(' ')
                  : generationFailureDescription ||
                    readableActivityValue ||
                    item.sourceLabel?.trim() ||
                    translate(
                      socialReply
                        ? 'descriptions.socialReply'
                        : item.topic === 'billing.credits'
                          ? 'descriptions.credits'
                          : item.topic.startsWith('publishing.')
                            ? 'descriptions.publishing'
                            : item.outcome === 'completed'
                              ? 'descriptions.completed'
                              : 'descriptions.failed',
                    );
            const body = (
              <>
                {thumbnail ? (
                  <span className="relative size-10 shrink-0 overflow-hidden rounded-sm bg-background">
                    <Image
                      src={thumbnail}
                      alt=""
                      fill
                      unoptimized
                      sizes="40px"
                      className="object-cover"
                    />
                  </span>
                ) : (
                  <span className="mt-0.5 shrink-0">{alertIcon(item)}</span>
                )}
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span
                      className={
                        request
                          ? 'min-w-0 break-words font-medium leading-5 text-foreground'
                          : 'min-w-0 truncate font-medium leading-5 text-foreground'
                      }
                    >
                      {title}
                    </span>
                    <DateText
                      className="shrink-0 text-xs text-muted-foreground"
                      value={item.occurredAt}
                    />
                  </span>
                  {/* A paused schedule says here what to do next. */}
                  <span
                    className={cn(
                      'text-xs leading-4 text-muted-foreground',
                      item.topic === 'workflow.status'
                        ? 'line-clamp-5'
                        : 'line-clamp-2',
                    )}
                  >
                    {description}
                  </span>
                  {!href && !request ? (
                    <span className="sr-only">{translate('unavailable')}</span>
                  ) : null}
                </span>
              </>
            );
            return (
              <li
                key={item.id}
                data-testid="notification-inbox-row"
                className="flex items-stretch hover:bg-accent focus-within:bg-accent"
              >
                <div className="flex w-8 shrink-0 items-start justify-center pt-2.5">
                  {!item.readAt ? (
                    <Button
                      variant={ButtonVariant.UNSTYLED}
                      size={ButtonSize.ICON}
                      withWrapper={false}
                      className="flex size-6 items-center justify-center rounded-sm"
                      ariaLabel={translate('markRead')}
                      title={translate('markRead')}
                      disabled={read.isPending}
                      onClick={() => read.mutate([item.id])}
                    >
                      <span className="size-1.5 rounded-full bg-info">
                        <span className="sr-only">{translate('unread')}</span>
                      </span>
                    </Button>
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  {href ? (
                    <Link
                      href={href}
                      onClick={() => {
                        if (!item.readAt) read.mutate([item.id]);
                        onNavigate?.();
                      }}
                      className="flex min-w-0 flex-1 items-start gap-2.5 py-3 pr-3 outline-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      {body}
                    </Link>
                  ) : (
                    <div className="flex min-w-0 flex-1 items-start gap-2.5 py-3 pr-3">
                      {body}
                    </div>
                  )}
                  {request && canDecide ? (
                    <div className="mb-3 flex flex-wrap gap-2 pr-3">
                      {request.status === 'pending' ? (
                        <Button
                          variant={ButtonVariant.SECONDARY}
                          size={ButtonSize.SM}
                          disabled={decision.isPending}
                          onClick={() =>
                            decision.mutate({
                              id: request.id,
                              action: 'decline',
                            })
                          }
                        >
                          {marketplace('decline')}
                        </Button>
                      ) : null}
                      <Button
                        size={ButtonSize.SM}
                        disabled={decision.isPending}
                        onClick={() =>
                          decision.mutate({ id: request.id, action: 'buy' })
                        }
                      >
                        {request.status === 'processing'
                          ? marketplace('check')
                          : marketplace('buy', { credits: request.credits })}
                      </Button>
                    </div>
                  ) : null}
                  {item.action ? (
                    // A sibling of the row link: links never nest.
                    <Link
                      href={item.action.href}
                      onClick={() => {
                        if (!item.readAt) read.mutate([item.id]);
                        onNavigate?.();
                      }}
                      className="-mt-1.5 mb-3 ml-6.5 inline-flex items-center gap-1.5 self-start rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Repeat2 aria-hidden="true" className="size-3.5" />
                      {translate('actions.repurpose', {
                        platform:
                          formatPlatformLabel(item.action.platform) ??
                          item.action.platform,
                      })}
                    </Link>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
        {canLoadMore ? (
          <Button
            variant={ButtonVariant.GHOST}
            size={ButtonSize.SM}
            withWrapper={false}
            className="w-full justify-center"
            disabled={history.isFetching}
            onClick={() => void history.fetchNextPage()}
          >
            {translate('loadMore')}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
