import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import { redirect } from 'next/navigation';
import type { SettingsOrganizationSubscriptionRouteProps } from '@/features/settings/props/subscription-page.props';
import SettingsReferralsPage from '../../(pages)/organization/referrals/content';

export default async function SettingsOrganizationReferralsContent({
  params,
}: SettingsOrganizationSubscriptionRouteProps) {
  // Referral rewards are paid in purchased credits, which only exist where
  // organization billing runs.
  if (!hasOrganizationBillingHint()) {
    const { orgSlug } = await params;
    redirect(createOrganizationAppRoute(orgSlug, APP_ROUTES.SETTINGS.CREDITS));
  }

  return <SettingsReferralsPage />;
}
