'use client';

import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import {
  hasOrganizationBillingHint,
  shouldShowCreditsNav,
} from '@genfeedai/config/license';
import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { getDesktopCreditsVisibility } from '@genfeedai/services/core/desktop-runtime.service';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import { EnvironmentService } from '@services/core/environment.service';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { Gift } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useSettingsPageAccess } from '@/features/settings/access/use-settings-page-access';
import AccountUsageCard from '@/features/settings/account-usage/AccountUsageCard';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';
import AddCreditsCard from '../billing/add-credits-card';
import ManagedCreditsCheckoutCard from './managed-credits-checkout-card';

/**
 * Credits surface: share of usage + top-up. It never shows a credit total.
 * - Org Stripe PAYG when SaaS/EE or a local PAYG price is configured.
 * - Managed Genfeed Cloud checkout only for community self-host without PAYG.
 */
export default function SettingsCreditsPage() {
  const runtime = useDesktopRuntimeContext();
  const showCredits = shouldShowCreditsNav(
    getDesktopCreditsVisibility(runtime),
  );
  const translate = useTranslations('common.settings.creditsBalance');

  if (!showCredits) {
    return (
      <div className="flex flex-col gap-4 pb-10">
        <Alert>
          <AlertTitle>{translate('unavailableTitle')}</AlertTitle>
          <AlertDescription>
            {translate('unavailableDescription')}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return <SettingsCreditsContent />;
}

function SettingsCreditsContent() {
  const settingsHref = useSettingsHref();
  const translate = useTranslations('common.settings.creditsBalance');
  const isBillingEnabled = hasOrganizationBillingHint();
  const { pages } = useSettingsPageAccess();
  const canOpenAffiliates = pages['organization/referrals'] !== 'refused';
  const hasLocalPaygPrice = Boolean(EnvironmentService.plans.payg);
  const useManagedCloudCheckout =
    isSelfHostedDeployment() && !isBillingEnabled && !hasLocalPaygPrice;

  return (
    <div className="flex flex-col gap-4 pb-10">
      <AccountUsageCard />

      {useManagedCloudCheckout ? (
        <ManagedCreditsCheckoutCard />
      ) : (
        <AddCreditsCard />
      )}

      {isBillingEnabled && !useManagedCloudCheckout && canOpenAffiliates ? (
        <Card>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <CardIcon tone="primary" size="md" icon={Gift} />
              <div>
                <Text as="p" size="sm" weight="semibold">
                  {translate('referralTitle')}
                </Text>
                <Text as="p" size="xs" color="muted">
                  {translate('referralDescription')}
                </Text>
              </div>
            </div>
            <Button asChild variant={ButtonVariant.SECONDARY}>
              <Link href={settingsHref(APP_ROUTES.SETTINGS.REFERRALS)}>
                {translate('viewReferrals')}
              </Link>
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
