'use client';

import {
  TRASH_RETENTION_DAYS,
  VIDEO_RETENTION_DAYS,
} from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useTranslations } from 'next-intl';
import { Component, type ReactNode } from 'react';

export interface UnavailableVideoNoticeProps {
  ingredientId: string;
  className?: string;
  /** `expired`: the retention sweep removed the file. `deleted`: a member did. */
  reason?: 'deleted' | 'expired';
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
 * Shown in place of a video that expired or was deleted from the Library. Its own
 * component, like `MasonryFailureNotice`, so a tile whose video still exists
 * calls no `useTranslations`. Where there is no intl provider the notice is
 * left out and the tile shows its placeholder alone.
 */
export default function UnavailableVideoNotice(
  props: UnavailableVideoNoticeProps,
): React.ReactElement {
  return (
    <QuietBoundary>
      <UnavailableVideoNoticeContent {...props} />
    </QuietBoundary>
  );
}

function UnavailableVideoNoticeContent({
  ingredientId,
  className,
  reason = 'expired',
}: UnavailableVideoNoticeProps): React.ReactElement {
  const translate = useTranslations(
    reason === 'deleted' ? 'common.videoDeleted' : 'common.videoRetention',
  );

  return (
    <div
      aria-live="polite"
      className={cn(
        'pointer-events-none absolute inset-x-3 bottom-3 rounded-lg bg-muted/90 px-3 py-2 text-center text-xs text-foreground/70 shadow-dropdown',
        className,
      )}
      data-testid={`video-${reason}-${ingredientId}`}
      role="status"
    >
      <p className="font-medium text-foreground">{translate('title')}</p>
      <p className="line-clamp-3">
        {translate('description', {
          days: TRASH_RETENTION_DAYS,
          payg: VIDEO_RETENTION_DAYS.PAYG,
          subscriber: VIDEO_RETENTION_DAYS.SUBSCRIBER,
        })}
      </p>
    </div>
  );
}
