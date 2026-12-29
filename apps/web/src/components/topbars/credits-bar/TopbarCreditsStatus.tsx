'use client';

import {
  hasOrganizationBillingHint,
  shouldShowCreditsNav,
} from '@genfeedai/config/license';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { getDesktopCreditsVisibility } from '@genfeedai/services/core/desktop-runtime.service';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { getAccountUsage } from '@/components/topbars/credits-bar/account-usage';
import { coerceFiniteBalance } from '@/components/topbars/credits-bar/coerce-finite-balance';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';
import { useUsageNotice } from '@/hooks/data/billing/use-usage-notice/use-usage-notice';
import { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';
import { useFeatureFlag } from '@/hooks/feature-flags/use-feature-flag';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';

interface TopbarCreditsStatusContentProps {
  creditsBreakdown: ReturnType<typeof useSubscription>['creditsBreakdown'];
  /**
   * Gates the ordinary low-balance warning. A weekly limit always warns, and
   * so does the "cannot afford a generation" paywall state, so people see why
   * generation stopped.
   */
  isLowBalanceWarningEnabled: boolean;
}

function TopbarCreditsStatusContent({
  creditsBreakdown,
  isLowBalanceWarningEnabled,
}: TopbarCreditsStatusContentProps) {
  const translate = useTranslations('ui.creditsStatus');
  const settingsHref = useSettingsHref();
  const { accessState, isTrialUsedUp } = useAccessState();
  // Server-computed and relative to the organization's plan or pack (see
  // `LowCreditThresholdService`). Unknown means no ordinary low warning.
  const lowCreditThreshold = coerceFiniteBalance(
    accessState?.lowCreditThreshold,
  );
  // GEN wallet from the shared topbar balances is the source of truth the
  // operator already sees. creditsBreakdown can be null while the subscription
  // query is loading, so it is only the fallback.
  const { genfeedBalance } = useTopbarBalances();
  const balance =
    coerceFiniteBalance(genfeedBalance) ??
    coerceFiniteBalance(creditsBreakdown?.total);

  const usage = getAccountUsage({
    balance,
    creditsBreakdown,
    lowCreditThreshold,
  });
  const usageNotice = useUsageNotice(usage);
  const isUsageNoticeShown =
    isLowBalanceWarningEnabled || usage.period === 'week';

  const copy = isTrialUsedUp
    ? {
        action: translate('buyCredits'),
        label: translate('unaffordableLabel'),
        message: translate('unaffordableMessage'),
      }
    : isUsageNoticeShown && usageNotice
      ? { action: translate('topUp'), ...usageNotice }
      : null;

  // Nothing renders while the balance is unknown or there is enough usage left.
  if (!copy) {
    return null;
  }

  const isCritical = isTrialUsedUp || usage.status === 'empty';

  return (
    <Button
      asChild
      size={ButtonSize.SM}
      textTransform="none"
      tooltip={copy.message}
      variant={ButtonVariant.SECONDARY}
      withWrapper={false}
    >
      <Link
        data-testid="topbar-credits-status"
        href={settingsHref(APP_ROUTES.SETTINGS.CREDITS)}
      >
        <span
          aria-hidden="true"
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            isCritical ? 'bg-destructive' : 'bg-warning',
          )}
        />
        <span className="max-sm:hidden">{copy.label}</span>
        <span
          aria-hidden="true"
          className="text-muted-foreground max-sm:hidden"
        >
          {/* ui-guard-allow:meta-line-separator -- divides a button's label from its action */}
          ·
        </span>
        <span className="font-semibold">
          <BuyerOnly fallback={translate('askOwner')}>{copy.action}</BuyerOnly>
        </span>
      </Link>
    </Button>
  );
}

function WebTopbarCreditsStatus(props: {
  isLowBalanceWarningEnabled: boolean;
}) {
  const { creditsBreakdown } = useSubscription();
  return (
    <TopbarCreditsStatusContent
      {...props}
      creditsBreakdown={creditsBreakdown}
    />
  );
}

/**
 * The out-of-credits and low-credits notice. One pill in the
 * topbar with one action that opens Credits; it replaces the page banner so
 * it shows on every page without moving content.
 */
export default function TopbarCreditsStatus() {
  const runtime = useDesktopRuntimeContext();
  const isLowBalanceWarningEnabled = useFeatureFlag('low_credits_banner');

  if (runtime.status === 'web') {
    if (!hasOrganizationBillingHint()) return null;
    return (
      <WebTopbarCreditsStatus
        isLowBalanceWarningEnabled={isLowBalanceWarningEnabled}
      />
    );
  }
  if (!shouldShowCreditsNav(getDesktopCreditsVisibility(runtime))) return null;
  return (
    <TopbarCreditsStatusContent
      creditsBreakdown={null}
      isLowBalanceWarningEnabled={isLowBalanceWarningEnabled}
    />
  );
}
