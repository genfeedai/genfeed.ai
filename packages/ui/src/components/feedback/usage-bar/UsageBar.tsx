'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { UsageBarProps } from '@genfeedai/props/ui/feedback/usage-bar.props';
import { Progress } from '@ui/primitives/progress';
import type { ProgressTone } from '@ui/primitives/progress.variants';
import DateText from '@ui/time/DateText';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';

function getTone({
  size,
  status,
}: Pick<UsageBarProps, 'size' | 'status'>): ProgressTone {
  if (status === 'empty') {
    return 'destructive';
  }
  if (status === 'low') {
    return 'warning';
  }
  return size === 'lg' ? 'primary' : 'neutral';
}

/**
 * The one way to show an account's usage: a share and the reset date, never a
 * credit total. The reset date shows only when the caller knows usage really
 * starts again then.
 */
export default function UsageBar({
  className,
  direction,
  hasExtraUsage = false,
  percent,
  resetAt,
  size = 'sm',
  status,
}: UsageBarProps) {
  const translate = useTranslations('ui.usageBar');
  const isLarge = size === 'lg';
  const translateStatus = useTranslations('ui.creditsStatus');
  // With no share to show, the words have to carry the warning.
  const unknownShareLabel =
    status === 'low' ? translateStatus('lowLabel') : translate('available');
  const label =
    percent === null ? unknownShareLabel : translate(direction, { percent });

  return (
    <div
      className={cn('flex flex-col', isLarge ? 'gap-3' : 'gap-2', className)}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Text
          as="span"
          size={isLarge ? 'lg' : 'sm'}
          weight={isLarge ? 'semibold' : 'medium'}
          color={status === 'empty' ? 'destructive' : undefined}
          className="tabular-nums"
        >
          {label}
        </Text>
        {resetAt ? (
          <Text as="span" size={isLarge ? 'sm' : 'xs'} color="muted">
            {translate('resets')} <DateText hasTime={false} value={resetAt} />
          </Text>
        ) : null}
      </div>
      {percent === null ? null : (
        <Progress
          aria-label={label}
          size={isLarge ? 'lg' : 'xs'}
          tone={getTone({ size, status })}
          value={percent}
        />
      )}
      <MetaLine
        as="p"
        items={[hasExtraUsage ? translate('extraUsage') : null]}
      />
    </div>
  );
}
