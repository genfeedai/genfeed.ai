'use client';

import {
  ButtonSize,
  ButtonVariant,
  CredentialPlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { isTikTokInboxDelivered } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import { Button } from '@ui/primitives/button';
import { ButtonGroup } from '@ui/primitives/button-group';
import { Checkbox } from '@ui/primitives/checkbox';
import FormDateTimePicker from '@ui/primitives/date-time-picker';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PostSidebarWhenDockProps } from '@/props/components/post-detail-sidebar.props';

import { getPlatformLabel } from './PostSidebarDestination';

type PublishMode = 'now' | 'schedule';

const DOCK_CLASS_NAME =
  'sticky bottom-0 z-10 flex flex-col gap-3 border-t border-border bg-background py-3';

/**
 * The pinned "When" dock at the bottom of the inspector. Publishing lives here:
 * Now publishes immediately, Schedule reveals the date picker. Published posts
 * show their publish time and a link to the live post instead.
 */
export default function PostSidebarWhenDock({
  post,
  scheduleDraft,
  isPublishBlocked = false,
  isSavingSchedule,
  isScheduleDirty,
  isPublished,
  browserTimezone,
  isTikTokReady = true,
  isChannelConnected = true,
  isChannelReconnectNeeded = false,
  connectChannelHref,
  onScheduleChange,
  onScheduleSave,
  onPublishNow,
  onPublishViaTikTokApp,
}: PostSidebarWhenDockProps) {
  const translate = useTranslations('agent.postSidebarSchedule');
  const inspectorTranslate = useTranslations('ui.postDetailInspector');
  // Scheduling is the default; the box turns it off and publishes right away.
  const [isPublishNow, setIsPublishNow] = useState(false);

  if (isTikTokInboxDelivered(post)) {
    return (
      <div className={DOCK_CLASS_NAME} data-testid="post-when-dock">
        <p className="text-sm text-muted-foreground">
          {inspectorTranslate('tiktokInboxFinish')}
        </p>
      </div>
    );
  }

  if (isPublished) {
    return (
      <div className={DOCK_CLASS_NAME} data-testid="post-when-dock">
        {/* The publish time already shows in the destination header. */}
        <h3 className="text-sm font-semibold">{translate('published')}</h3>
        {post.url ? (
          <Button
            asChild
            ariaLabel={translate('viewOn', {
              platform: getPlatformLabel(
                post.platform,
                inspectorTranslate('unknownPlatform'),
              ),
            })}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
            className="w-full"
          >
            <Link href={post.url} target="_blank" rel="noopener noreferrer">
              {post.platform ? getPlatformIcon(post.platform, 'size-4') : null}
              {translate('view')}
            </Link>
          </Button>
        ) : null}
      </div>
    );
  }

  const activeMode: PublishMode =
    onPublishNow && isPublishNow ? 'now' : 'schedule';
  const isTikTok = post.platform === CredentialPlatform.TIKTOK;
  const isTikTokBlocked = isTikTok && !isTikTokReady;
  const isChannelMissing = !isChannelConnected;
  const missingLabel = isChannelMissing
    ? translate(
        isChannelReconnectNeeded ? 'reconnectChannel' : 'connectChannel',
      )
    : isTikTokBlocked
      ? translate('finishTikTokSettings')
      : activeMode === 'schedule' && !scheduleDraft
        ? translate('chooseDateTime')
        : undefined;
  const isBlocked =
    isSavingSchedule || isPublishBlocked || isTikTokBlocked || isChannelMissing;
  // A publish hold pauses a post that already has its time. A member saving it
  // in the app is the review that clears the hold, so it needs no edit first.
  const isPaused = post.targetExecutionState === TargetExecutionState.PAUSED;

  return (
    <div className={DOCK_CLASS_NAME} data-testid="post-when-dock">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{translate('when')}</h3>
        <p
          className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
          data-testid="post-when-readiness"
        >
          <span
            aria-hidden="true"
            className={cn(
              'gen-dot',
              missingLabel ? 'gen-dot-warning' : 'gen-dot-success',
            )}
          />
          <span className="truncate">{missingLabel ?? translate('ready')}</span>
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <FormDateTimePicker
          value={scheduleDraft}
          timezone={browserTimezone}
          isDisabled={activeMode === 'now'}
          onChange={(value: Date | null) =>
            onScheduleChange(value ? value.toISOString() : '')
          }
        />
        <p className="text-xs text-muted-foreground">
          {translate('scheduledTime')} ·{' '}
          {browserTimezone || translate('localTimezone')}
        </p>
      </div>

      {onPublishNow ? (
        <Checkbox
          isChecked={isPublishNow}
          label={translate('publishNow')}
          onCheckedChange={(checked) => setIsPublishNow(checked === true)}
        />
      ) : null}

      {activeMode === 'schedule' ? (
        <Button
          label={
            isSavingSchedule
              ? translate('saving')
              : isPaused
                ? translate('approveAndSchedule')
                : translate('schedule')
          }
          variant={ButtonVariant.DEFAULT}
          className="w-full"
          withWrapper={false}
          isLoading={isSavingSchedule}
          isDisabled={
            (!isScheduleDirty && !isPaused) || !scheduleDraft || isBlocked
          }
          onClick={onScheduleSave}
        />
      ) : onPublishViaTikTokApp ? (
        <div className="flex flex-col gap-2">
          <ButtonGroup>
            <Button
              label={
                isSavingSchedule
                  ? translate('publishing')
                  : translate('publishToTikTok')
              }
              variant={ButtonVariant.DEFAULT}
              className="min-w-0 flex-1"
              withWrapper={false}
              isLoading={isSavingSchedule}
              isDisabled={isBlocked}
              onClick={onPublishNow}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ariaLabel={translate('moreTikTokOptions')}
                  label={<ChevronDown className="size-4" />}
                  variant={ButtonVariant.DEFAULT}
                  size={ButtonSize.ICON}
                  withWrapper={false}
                  isDisabled={isBlocked}
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuItem onSelect={onPublishViaTikTokApp}>
                  <div className="space-y-0.5">
                    <p className="font-medium">
                      {translate('publishViaTikTokApp')}
                    </p>
                    <p className="text-muted-foreground text-xs normal-case">
                      {translate('publishViaTikTokAppDescription')}
                    </p>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
          <p className="text-muted-foreground text-xs">
            {translate('musicConfirmationPrefix')}{' '}
            <Link
              className="text-foreground underline underline-offset-2"
              href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
              rel="noreferrer"
              target="_blank"
            >
              {translate('musicConfirmation')}
            </Link>
            .
          </p>
        </div>
      ) : (
        <Button
          label={
            isSavingSchedule ? translate('publishing') : translate('publishNow')
          }
          variant={ButtonVariant.DEFAULT}
          className="w-full"
          withWrapper={false}
          isLoading={isSavingSchedule}
          isDisabled={isBlocked}
          onClick={onPublishNow}
        />
      )}

      {isChannelMissing && connectChannelHref ? (
        <Button
          asChild
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
          className="w-full"
        >
          <Link href={connectChannelHref}>
            {translate(
              isChannelReconnectNeeded
                ? 'reconnectChannelAction'
                : 'connectChannelAction',
            )}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
