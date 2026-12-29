'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { ITopbarBalanceSegment } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { formatCompactNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import type {
  UsageShare,
  UsageStatus,
} from '@genfeedai/props/ui/feedback/usage-bar.props';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import UsageBar from '@ui/feedback/usage-bar/UsageBar';
import { Button } from '@ui/primitives/button';
import { DropdownMenuSeparator } from '@ui/primitives/dropdown-menu';
import { Text } from '@ui/typography/text';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useUsageNotice } from '@/hooks/data/billing/use-usage-notice/use-usage-notice';

type Props = {
  billingHref: string;
  /** Share of usage; its `unknown` status means the balance is not known. */
  usage: UsageShare;
  /** True while an unknown balance is loading: no red zero flash. */
  isLoading?: boolean;
  visibleProviderSegments: ITopbarBalanceSegment[];
};

const SEVERITY_BY_STATUS: Record<
  UsageStatus,
  'critical' | 'warning' | 'healthy' | 'unavailable'
> = {
  empty: 'critical',
  healthy: 'healthy',
  low: 'warning',
  unknown: 'unavailable',
};

/**
 * Usage block for the account menu: how much of the plan is used, when it
 * resets, and the Buy credits path. It never shows a credit total.
 */
export default function CreditsMenuSection({
  billingHref,
  isLoading = false,
  usage,
  visibleProviderSegments,
}: Props) {
  const translate = useTranslations('ui.usageBar');
  const translateStatus = useTranslations('ui.creditsStatus');
  const href = billingHref || APP_ROUTES.SETTINGS.CREDITS;
  const severity = isLoading ? 'loading' : SEVERITY_BY_STATUS[usage.status];
  const isCritical = severity === 'critical';
  const isWarning = severity === 'warning';
  const notice = useUsageNotice(usage);

  return (
    <div data-testid="account-credits" data-severity={severity}>
      <div className="px-2 py-1.5">
        {severity === 'loading' || severity === 'unavailable' ? (
          <Text as="p" size="xs" color="muted">
            {translate(severity)}
          </Text>
        ) : (
          <UsageBar {...usage} />
        )}
      </div>

      {visibleProviderSegments.length > 0 ? (
        <>
          <DropdownMenuSeparator />
          <div className="px-2 py-1.5">
            <Text as="p" variant="eyebrow" className="mb-1.5">
              {translate('providers')}
            </Text>
            <div className="flex flex-col gap-1">
              {visibleProviderSegments.map((segment) => (
                <div
                  key={segment.provider}
                  className="flex items-center justify-between gap-2 text-xs text-foreground/70"
                >
                  <span className="truncate">{segment.label}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {segment.status === 'available' &&
                    typeof segment.balance === 'number'
                      ? formatCompactNumber(segment.balance)
                      : '--'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {/* ui-guard-allow:notice-tone-box -- tinted credits panel in the topbar menu that wraps the balance rows, not a notice */}
      <div
        className={cn(
          'flex flex-col gap-2 p-2 pt-1',
          isCritical && 'rounded-md bg-destructive/5',
          isWarning && 'rounded-md bg-warning/5',
        )}
      >
        {notice && !isLoading ? (
          <p
            className={cn(
              'px-0.5 text-2xs leading-snug',
              isCritical && 'font-medium text-destructive',
              isWarning && 'text-warning',
            )}
          >
            {notice.message}
          </p>
        ) : null}
        <BuyerOnly>
          <Button
            asChild
            withWrapper={false}
            variant={
              isCritical ? ButtonVariant.DESTRUCTIVE : ButtonVariant.DEFAULT
            }
            textTransform="none"
            className="w-full justify-center"
            data-testid="account-credits-buy"
          >
            <Link href={href}>
              <Plus className="size-4" aria-hidden />
              {translateStatus('buyCredits')}
            </Link>
          </Button>
        </BuyerOnly>
      </div>
    </div>
  );
}
