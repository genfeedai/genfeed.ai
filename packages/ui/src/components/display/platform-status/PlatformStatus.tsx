'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { getPlatformBrand } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import { PLATFORM_STATUS_TONE } from '@genfeedai/helpers/ui/platform-status/platform-status.helper';
import type { PlatformStatusProps } from '@genfeedai/props/ui/display/platform-status.props';
import { Badge } from '@ui/primitives/badge';
import { Globe } from 'lucide-react';
import { useTranslations } from 'next-intl';

const TONE_VARIANTS = {
  error: 'destructive',
  neutral: 'secondary',
  success: 'success',
  warning: 'warning',
} as const;

/**
 * One platform and where it stands: the platform logo and name, then a dot and
 * the status in plain muted text. It is a row, not a chip: no fill, no border,
 * no uppercase, so a list of them inside a card, panel or dialog never boxes a
 * box. The state decides the dot and the label, so a state reads the same on
 * every screen. Use `PlatformBadge` when only the platform is shown.
 */
export default function PlatformStatus({
  platform,
  state,
  className,
}: PlatformStatusProps) {
  const translate = useTranslations('ui.platformStatus');
  const brand = getPlatformBrand(platform);
  const name = brand?.label ?? formatPlatformLabel(platform);

  if (!name) {
    return <span className="text-foreground/50">-</span>;
  }

  const Icon = brand?.icon ?? Globe;

  return (
    <span className={cn('inline-flex items-center gap-2 text-sm', className)}>
      <Icon
        aria-hidden="true"
        className={cn('size-4 shrink-0', brand?.iconColor)}
      />
      <span className="font-medium">{name}</span>
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Badge
          aria-hidden="true"
          isDot
          variant={TONE_VARIANTS[PLATFORM_STATUS_TONE[state]]}
        />
        {translate(state)}
      </span>
    </span>
  );
}
