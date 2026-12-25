'use client';

import { ButtonVariant, formatPlatformLabel } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

interface RemovedPostBadgeProps {
  className?: string;
  /** Left out when the post went to different networks. */
  platform?: string | null;
  removedAt: string;
}

/**
 * Marks a post its network no longer has. Hovering, tapping or tabbing to it
 * says since when and what that changes in Genfeed. A popover, not a tooltip:
 * a tooltip never opens on a tap.
 */
export default function RemovedPostBadge({
  className,
  platform,
  removedAt,
}: RemovedPostBadgeProps) {
  const locale = useLocale();
  const translate = useTranslations('ui.postDetailInspector');
  const [isOpen, setIsOpen] = useState(false);
  const badge = <Badge variant="warning">{translate('removed.label')}</Badge>;
  const platformLabel = formatPlatformLabel(platform);

  if (!platformLabel) {
    return <span className={cn('inline-flex', className)}>{badge}</span>;
  }

  const description = translate('removed.description', {
    date: new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(
      new Date(removedAt),
    ),
    platform: platformLabel,
  });

  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <Button
          className={cn(
            'inline-flex w-fit rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            className,
          )}
          onBlur={() => setIsOpen(false)}
          onClick={(event) => event.stopPropagation()}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) {
              setIsOpen(true);
            }
          }}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse') {
              setIsOpen(true);
            }
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === 'mouse') {
              setIsOpen(false);
            }
          }}
          textTransform="none"
          type="button"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          {badge}
          <span className="sr-only">{description}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={translate('removed.label')}
        className="p-3 text-xs leading-relaxed"
        collisionPadding={8}
        // Focus stays on the badge, so opening and closing never move it.
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {description}
      </PopoverContent>
    </Popover>
  );
}
