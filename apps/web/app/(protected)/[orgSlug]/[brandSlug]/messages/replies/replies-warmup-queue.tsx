'use client';

import { ButtonSize, ButtonVariant, CardGap } from '@genfeedai/contracts';
import { ASSISTED_X_REPLY_MAX_LENGTH } from '@genfeedai/contracts/constants';
import type { IAssistedReplyUsage } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import type { BotActivity } from '@genfeedai/models/automation/bot-activity.model';
import { BotActivitiesService } from '@genfeedai/services/automation/bot-activities.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { useQueryClient } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { openInNewTab } from '@/lib/navigation/open-in-new-tab';

const LEADING_AT_SIGN_PATTERN = /^@/;
const QUEUE_LIMIT = 20;
const REPLY_QUEUE_KEY = ['reply-warmup-queue'] as const;
const REPLY_QUEUE_USAGE_KEY = ['reply-warmup-usage'] as const;
const EMPTY_ITEMS: BotActivity[] = [];

/**
 * Replies the account monitor drafted for accounts that never contacted the
 * brand. Genfeed does not post them: each opens in X's own composer and counts
 * toward the daily cap once the person confirms they posted it.
 */
export default function RepliesWarmupQueue() {
  const translate = useTranslations('common.automation.replies.queue');
  const getBotActivitiesService = useAuthedService((token: string) =>
    BotActivitiesService.getInstance(token),
  );
  const queryClient = useQueryClient();
  // Cached per viewer: coming back to Replies paints the queue and the daily
  // usage at once, then refreshes them in the background.
  const queueQuery = useAuthedQuery({
    queryFn: async (service) => {
      const queue = await service.findAwaitingApproval({ limit: QUEUE_LIMIT });
      return queue.data;
    },
    queryKey: [...REPLY_QUEUE_KEY, { limit: QUEUE_LIMIT }],
    service: (token: string) => BotActivitiesService.getInstance(token),
  });
  const usageQuery = useAuthedQuery({
    queryFn: (service) => service.getReplyQueueUsage(),
    queryKey: REPLY_QUEUE_USAGE_KEY,
    service: (token: string) => BotActivitiesService.getInstance(token),
  });
  const items = queueQuery.data ?? EMPTY_ITEMS;
  const usage = usageQuery.data ?? null;
  const isLoading = queueQuery.isPending;
  const loadError = queueQuery.error ?? usageQuery.error;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [openedIds, setOpenedIds] = useState<string[]>([]);
  const [busyIds, setBusyIds] = useState<string[]>([]);

  // use-effect-audit: ignore reports a load failure to the logger and notifications
  useEffect(() => {
    if (!loadError) {
      return;
    }
    logger.error('Warm-up reply queue failed to load', loadError);
    toast.error(translate('loadFailed'));
  }, [loadError, translate]);

  function draftOf(item: BotActivity): string {
    return drafts[item.id] ?? item.draftReplyText ?? '';
  }

  async function runAction(item: BotActivity, action: () => Promise<void>) {
    setBusyIds((previous) => [...previous, item.id]);
    try {
      await action();
    } catch (error: unknown) {
      logger.error('Warm-up reply action failed', error);
      toast.error(getJsonApiErrorMessage(error, translate('actionFailed')));
    } finally {
      setBusyIds((previous) => previous.filter((id) => id !== item.id));
    }
  }

  function applyUsage(nextUsage: IAssistedReplyUsage) {
    queryClient.setQueriesData<IAssistedReplyUsage>(
      { queryKey: REPLY_QUEUE_USAGE_KEY },
      nextUsage,
    );
  }

  function removeItem(id: string) {
    queryClient.setQueriesData<BotActivity[]>(
      { queryKey: REPLY_QUEUE_KEY },
      (previous) => previous?.filter((row) => row.id !== id),
    );
    setOpenedIds((previous) => previous.filter((openedId) => openedId !== id));
  }

  function handleOpen(item: BotActivity) {
    // The tab opens inside the click, before any request, so a popup blocker
    // allows it; runAction starts its action synchronously for the same reason.
    return runAction(item, async () => {
      await openInNewTab(async () => {
        const service = await getBotActivitiesService();
        const result = await service.openReplyQueueItem(item.id, draftOf(item));
        return result.intentUrl;
      });
      setOpenedIds((previous) => [...previous, item.id]);
      toast.message(translate('opened'));
    });
  }

  function handlePosted(item: BotActivity) {
    return runAction(item, async () => {
      const service = await getBotActivitiesService();
      applyUsage(await service.confirmReplyQueueItemPosted(item.id));
      removeItem(item.id);
      toast.success(translate('posted'));
    });
  }

  function handleDismiss(item: BotActivity) {
    return runAction(item, async () => {
      const service = await getBotActivitiesService();
      applyUsage(await service.dismissReplyQueueItem(item.id));
      removeItem(item.id);
      toast.message(translate('dismissed'));
    });
  }

  const isCapReached = usage ? usage.remainingToday <= 0 : false;

  return (
    <Card
      label={translate('title')}
      gap={CardGap.LG}
      headerAction={
        usage ? (
          <Badge variant={isCapReached ? 'warning' : 'outline'}>
            {translate('usage', {
              cap: usage.dailyCap,
              posted: usage.postedToday,
            })}
          </Badge>
        ) : null
      }
    >
      {usage?.nextAllowedAt ? (
        <p className="text-sm text-muted-foreground">
          {translate('nextAllowed', {
            time: formatShortDate(usage.nextAllowedAt),
          })}
        </p>
      ) : null}
      {!isLoading && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{translate('empty')}</p>
      ) : null}
      {items.map((item) => {
        const draft = draftOf(item);
        const author = (item.triggerTweetAuthorUsername ?? '').replace(
          LEADING_AT_SIGN_PATTERN,
          '',
        );
        const isBusy = busyIds.includes(item.id);
        const hasOpened = openedIds.includes(item.id);

        return (
          <div
            key={item.id}
            className="flex flex-col gap-3 border-t border-border pt-4"
          >
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium">@{author}</span>
              <p className="text-sm text-muted-foreground">
                {item.triggerTweetText}
              </p>
            </div>
            <Textarea
              aria-label={translate('replyLabel', { author })}
              isDisabled={isBusy}
              maxLength={ASSISTED_X_REPLY_MAX_LENGTH}
              onChange={(event) =>
                setDrafts((previous) => ({
                  ...previous,
                  [item.id]: event.target.value,
                }))
              }
              value={draft}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                isDisabled={isBusy || isCapReached || !draft.trim()}
                onClick={() => void handleOpen(item)}
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
              >
                {translate('openInX')}
              </Button>
              {hasOpened ? (
                <Button
                  isDisabled={isBusy}
                  onClick={() => void handlePosted(item)}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                >
                  {translate('markPosted')}
                </Button>
              ) : null}
              <Button
                isDisabled={isBusy}
                onClick={() => void handleDismiss(item)}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
              >
                {translate('dismiss')}
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">
                {translate('characters', {
                  count: draft.length,
                  max: ASSISTED_X_REPLY_MAX_LENGTH,
                })}
              </span>
            </div>
          </div>
        );
      })}
    </Card>
  );
}
