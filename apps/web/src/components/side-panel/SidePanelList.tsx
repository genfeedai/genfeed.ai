'use client';

import { CardEmptySize } from '@genfeedai/contracts';
import type { SidePanelListProps } from '@genfeedai/props/ui/side-panel.props';
import { SkeletonList } from '@ui/display/skeleton/skeleton';
import { EmptyState } from '@ui/primitives/empty-state';
import { SHELL_PANEL_TOOLBAR_CLASS } from '@ui-constants/shell-chrome.constant';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

/** The newest records of one kind, with the way to the page that has them all. */
export default function SidePanelList({
  children,
  emptyTitle,
  isEmpty,
  isError,
  isLoading,
  onRetry,
  skeleton = <SkeletonList />,
  viewAll,
}: SidePanelListProps) {
  const translate = useTranslations('common.sidePanel');

  return (
    <>
      <div className={SHELL_PANEL_TOOLBAR_CLASS}>
        <h2 className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {translate('newest')}
        </h2>
        <Link
          className="shrink-0 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          href={viewAll.href}
        >
          {viewAll.label}
        </Link>
      </div>
      <div className="scroll-fade-y min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {isLoading ? (
          <div aria-label={translate('loading')} role="status">
            {skeleton}
          </div>
        ) : isError ? (
          <div role="alert">
            <EmptyState
              action={{ label: translate('retry'), onClick: onRetry }}
              size={CardEmptySize.SM}
              title={translate('loadFailed')}
            />
          </div>
        ) : isEmpty ? (
          <EmptyState size={CardEmptySize.SM} title={emptyTitle} />
        ) : (
          children
        )}
      </div>
    </>
  );
}
