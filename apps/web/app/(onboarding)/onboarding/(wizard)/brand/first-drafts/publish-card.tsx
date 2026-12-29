'use client';

import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import { getPlatformBrand } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import { useViewerTimeZone } from '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import FormDateTimePicker from '@ui/primitives/date-time-picker';
import { InlineMessage } from '@ui/primitives/inline-message';
import Image from 'next/image';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PublishCardProps } from '@/features/onboarding/props/first-drafts.props';

const HOUR_MS = 3_600_000;

/** The same time tomorrow, on the full hour. */
function suggestTime(): string {
  return new Date(
    Math.ceil((Date.now() + 24 * HOUR_MS) / HOUR_MS) * HOUR_MS,
  ).toISOString();
}

/** One of the first posts, with its channel and what can be done with it. */
export default function PublishCard({
  imageUrl,
  isBusy,
  isConnecting,
  isDisabled,
  item: { channel, draft, error, post, status },
  onConnect,
  onSend,
}: PublishCardProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const format = useFormatter();
  const timezone = useViewerTimeZone();
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  const platform = t(`platforms.${draft.platform}`);
  const brand = getPlatformBrand(draft.platform);
  const canSend = status === 'draft' || status === 'failed';
  const failure =
    error ??
    (status === 'failed'
      ? (post.targetError?.message ?? t('publish.failed'))
      : undefined);
  const statusLabel = canSend
    ? t(`publish.channel.${channel.state}`)
    : status === 'scheduled' && post.scheduledDate
      ? t('publish.scheduledFor', {
          date: format.dateTime(new Date(post.scheduledDate), {
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            month: 'short',
          }),
        })
      : t(status === 'published' ? 'publish.published' : 'publish.publishing');
  const isSettled =
    status === 'published' || (canSend && channel.state === 'ready');

  return (
    <Card padding={CardPadding.MD}>
      <div
        className="flex h-full flex-col gap-3"
        data-testid={`onboarding-publish-${draft.platform}`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {brand ? (
            <brand.icon
              aria-hidden="true"
              className={`size-4 shrink-0 ${brand.iconColor}`}
            />
          ) : null}
          <h3 className="text-sm font-medium text-foreground">{platform}</h3>
          <InlineMessage
            as="span"
            size="xs"
            tone={isSettled ? 'success' : 'muted'}
          >
            {statusLabel}
          </InlineMessage>
        </div>
        {imageUrl ? (
          <Image
            alt={t('imageAlt', { platform })}
            className="aspect-video w-full rounded-md object-cover"
            height={270}
            src={imageUrl}
            unoptimized
            width={480}
          />
        ) : null}
        <p className="line-clamp-3 text-sm text-muted-foreground">
          {post.description || draft.text}
        </p>
        {failure && canSend ? (
          <InlineMessage size="xs" tone="error">
            {failure}
          </InlineMessage>
        ) : null}
        <div className="mt-auto flex flex-col gap-2">
          {canSend && channel.state === 'ready' && scheduledAt !== null ? (
            <>
              <FormDateTimePicker
                isDisabled={isDisabled}
                onChange={(date) =>
                  setScheduledAt(date ? date.toISOString() : '')
                }
                timezone={timezone}
                value={scheduledAt}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  isDisabled={isDisabled || !scheduledAt}
                  isLoading={isBusy}
                  label={t('publish.confirmSchedule')}
                  onClick={() => onSend(scheduledAt)}
                  size={ButtonSize.SM}
                />
                <Button
                  isDisabled={isDisabled}
                  label={t('publish.cancel')}
                  onClick={() => setScheduledAt(null)}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                />
              </div>
            </>
          ) : canSend && channel.state === 'ready' ? (
            <div className="flex flex-wrap gap-2">
              <Button
                ariaLabel={t('publish.nowOn', { platform })}
                isDisabled={isDisabled}
                isLoading={isBusy}
                label={t('publish.now')}
                onClick={() => onSend()}
                size={ButtonSize.SM}
              />
              <Button
                ariaLabel={t('publish.scheduleOn', { platform })}
                isDisabled={isDisabled}
                label={t('publish.schedule')}
                onClick={() => setScheduledAt(suggestTime())}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            </div>
          ) : canSend && channel.state !== 'several' ? (
            <div>
              <Button
                isDisabled={isDisabled}
                isLoading={isConnecting}
                label={t('connections.connectPlatform', { platform })}
                onClick={onConnect}
                size={ButtonSize.SM}
              />
            </div>
          ) : status === 'published' && post.url ? (
            <div>
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                <Link href={post.url} rel="noopener noreferrer" target="_blank">
                  {t('publish.view', { platform })}
                </Link>
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
