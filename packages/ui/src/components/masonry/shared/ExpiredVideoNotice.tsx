'use client';

import {
  TRASH_RETENTION_DAYS,
  VIDEO_RETENTION_DAYS,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useTranslations } from 'next-intl';
import { Component, type ReactNode } from 'react';

export interface VideoNoticeProps {
  ingredientId: string;
  className?: string;
}

/**
 * Renders nothing when its children throw. Public galleries (profiles, the
 * marketing site) mount a tile without an intl provider, so `useTranslations`
 * throws there: a missing caption must not take the gallery down.
 */
class QuietBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render(): ReactNode {
    return this.state.hasError ? null : this.props.children;
  }
}

/**
 * Shown in place of a video whose file the retention sweep deleted. Its own
 * component, like `MasonryFailureNotice`, so a tile whose video still exists
 * calls no `useTranslations`. Where there is no intl provider the notice is
 * left out and the tile shows its placeholder alone.
 */
export default function ExpiredVideoNotice(
  props: VideoNoticeProps,
): React.ReactElement {
  return (
    <QuietBoundary>
      <ExpiredVideoNoticeContent {...props} />
    </QuietBoundary>
  );
}

/** Shown in place of a video a member deleted from the Library. */
export function DeletedVideoNotice(
  props: VideoNoticeProps,
): React.ReactElement {
  return (
    <QuietBoundary>
      <DeletedVideoNoticeContent {...props} />
    </QuietBoundary>
  );
}

function ExpiredVideoNoticeContent({
  ingredientId,
  className,
}: VideoNoticeProps): React.ReactElement {
  const translate = useTranslations('common.videoRetention');

  return (
    <VideoNotice
      className={className}
      description={translate('description', {
        payg: VIDEO_RETENTION_DAYS.PAYG,
        subscriber: VIDEO_RETENTION_DAYS.SUBSCRIBER,
      })}
      testId={`video-expired-${ingredientId}`}
      title={translate('title')}
    />
  );
}

function DeletedVideoNoticeContent({
  ingredientId,
  className,
}: VideoNoticeProps): React.ReactElement {
  const translate = useTranslations('common.videoDeleted');

  return (
    <VideoNotice
      className={className}
      description={translate('description', { days: TRASH_RETENTION_DAYS })}
      testId={`video-deleted-${ingredientId}`}
      title={translate('title')}
    />
  );
}

function VideoNotice({
  className,
  description,
  testId,
  title,
}: {
  className?: string;
  description: string;
  testId: string;
  title: string;
}): React.ReactElement {
  return (
    <div
      aria-live="polite"
      className={cn(
        'pointer-events-none absolute inset-x-3 bottom-3 rounded-lg bg-muted/90 px-3 py-2 text-center text-xs text-foreground/70 shadow-dropdown',
        className,
      )}
      data-testid={testId}
      role="status"
    >
      <p className="font-medium text-foreground">{title}</p>
      <p className="line-clamp-3">{description}</p>
    </div>
  );
}
