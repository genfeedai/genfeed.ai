'use client';

import { shouldShowCreditsNav } from '@genfeedai/config/license';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { ButtonVariant, CardGap, CardPadding } from '@genfeedai/contracts';
import { getDesktopCreditsVisibility } from '@genfeedai/services/core/desktop-runtime.service';
import Card from '@ui/card/Card';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import UsageBar from '@ui/feedback/usage-bar/UsageBar';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { getAccountUsage } from '@/components/topbars/credits-bar/account-usage';
import { coerceFiniteBalance } from '@/components/topbars/credits-bar/coerce-finite-balance';
import { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';

/**
 * The account's share of usage on settings pages, with a plain warning before
 * it runs out. Renders nothing where the install has no wallet.
 */
export default function AccountUsageCard() {
  const runtime = useDesktopRuntimeContext();

  return shouldShowCreditsNav(getDesktopCreditsVisibility(runtime)) ? (
    <AccountUsageContent />
  ) : null;
}

function AccountUsageContent() {
  const { creditsBreakdown, error, isLoading, refreshCreditsBreakdown } =
    useSubscription();
  const { accessState } = useAccessState();
  const [isRetryingBalance, setIsRetryingBalance] = useState(false);
  const translate = useTranslations('common.settings.creditsBalance');
  const translateStatus = useTranslations('ui.creditsStatus');

  async function handleBalanceRetry() {
    setIsRetryingBalance(true);
    try {
      await refreshCreditsBreakdown();
    } finally {
      setIsRetryingBalance(false);
    }
  }

  if (isLoading) {
    return (
      <Card label={translate('usage')} data-testid="credits-balance-loading">
        <SkeletonCard showImage={false} />
      </Card>
    );
  }

  if (error) {
    return (
      <Card label={translate('usage')}>
        <Alert
          variant="destructive"
          icon={<TriangleAlert aria-hidden="true" className="size-4" />}
        >
          <AlertDescription>{translate('loadError')}</AlertDescription>
        </Alert>
        <Button
          variant={ButtonVariant.SECONDARY}
          isLoading={isRetryingBalance}
          onClick={() => void handleBalanceRetry()}
          withWrapper={false}
        >
          {translate('retryUsage')}
        </Button>
      </Card>
    );
  }

  if (!creditsBreakdown) {
    return null;
  }

  const usage = getAccountUsage({
    balance: creditsBreakdown.total,
    creditsBreakdown,
    lowCreditThreshold: coerceFiniteBalance(accessState?.lowCreditThreshold),
  });

  return (
    <Card label={translate('usage')} padding={CardPadding.LG} gap={CardGap.LG}>
      {usage.status === 'low' || usage.status === 'empty' ? (
        <Alert
          variant={usage.status === 'empty' ? 'destructive' : 'warning'}
          icon={<TriangleAlert aria-hidden="true" className="size-4" />}
        >
          <AlertTitle>
            {translateStatus(
              usage.status === 'empty' ? 'outLabel' : 'lowLabel',
            )}
          </AlertTitle>
          <AlertDescription>
            {translateStatus(
              usage.status === 'empty' ? 'outMessage' : 'lowMessage',
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      <UsageBar {...usage} size="lg" />
      {usage.direction === 'left' || usage.hasExtraUsage ? (
        <Text as="p" size="xs" color="muted">
          {translate(usage.direction === 'left' ? 'leftNote' : 'extraNote')}
        </Text>
      ) : null}
    </Card>
  );
}
