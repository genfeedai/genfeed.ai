'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, type ReactNode, useState } from 'react';
import { Button } from './button';

export interface Notice {
  content: ReactNode;
  id: string;
}

export interface NoticeQueueProps {
  /** Every notice that is due, the most urgent first. */
  notices: readonly Notice[];
}

/**
 * The one place a surface shows its notices: a single notice at a time, never a
 * stack. The most urgent one shows; the others wait behind a "1 of 2" step, so
 * a message that needs an answer is never dropped. When a more urgent notice
 * arrives it takes the place of whichever one was open.
 */
export function NoticeQueue({
  notices,
}: NoticeQueueProps): ReactElement | null {
  const translate = useTranslations('ui.noticeQueue');
  const topId = notices[0]?.id ?? null;
  const [selection, setSelection] = useState({ id: topId, topId });
  if (selection.topId !== topId) {
    setSelection({ id: topId, topId });
  }

  if (notices.length === 0) {
    return null;
  }

  const selectedIndex = Math.max(
    0,
    notices.findIndex((notice) => notice.id === selection.id),
  );

  return (
    <div data-testid="notice-queue">
      {notices.map((notice, index) => (
        // Waiting notices stay mounted: one may hold a request in flight.
        <div
          data-notice={notice.id}
          hidden={index !== selectedIndex}
          key={notice.id}
        >
          {notice.content}
        </div>
      ))}
      {notices.length > 1 ? (
        <div className="flex items-center justify-end gap-1 px-3 py-1 text-xs tabular-nums text-muted-foreground">
          <span>
            {translate('position', {
              current: selectedIndex + 1,
              total: notices.length,
            })}
          </span>
          <Button
            ariaLabel={translate('next')}
            className="size-6"
            icon={<ChevronRight className="size-3.5" />}
            onClick={() =>
              setSelection({
                id: notices[(selectedIndex + 1) % notices.length].id,
                topId,
              })
            }
            size={ButtonSize.ICON}
            tooltip={translate('next')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </div>
      ) : null}
    </div>
  );
}
