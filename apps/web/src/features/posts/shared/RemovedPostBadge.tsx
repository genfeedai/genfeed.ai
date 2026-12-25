'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { useLocale, useTranslations } from 'next-intl';

interface RemovedPostBadgeProps {
  className?: string;
  /** Left out when the post went to different networks. */
  platform?: string | null;
  removedAt: string;
}

/**
 * Marks a post its network no longer has. Hovering it says since when and what
 * that changes in Genfeed; screen readers get the same sentence.
 */
export default function RemovedPostBadge({
  className,
  platform,
  removedAt,
}: RemovedPostBadgeProps) {
  const locale = useLocale();
  const translate = useTranslations('ui.postDetailInspector');
  const platformLabel = formatPlatformLabel(platform);
  const description = platformLabel
    ? translate('removed.description', {
        date: new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(
          new Date(removedAt),
        ),
        platform: platformLabel,
      })
    : undefined;

  return (
    <SimpleTooltip label={description}>
      <span className={cn('inline-flex', className)}>
        <Badge variant="warning">{translate('removed.label')}</Badge>
        {description ? <span className="sr-only">{description}</span> : null}
      </span>
    </SimpleTooltip>
  );
}
