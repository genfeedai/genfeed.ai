import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import { redirect } from 'next/navigation';
import type { SettingsOrganizationSubscriptionRouteProps } from '@/features/settings/props/subscription-page.props';
import SettingsSubscriptionPage from '../../(pages)/organization/subscription/content';

export default async function SettingsOrganizationSubscriptionContent({
  params,
}: SettingsOrganizationSubscriptionRouteProps) {
  if (!hasOrganizationBillingHint()) {
    const { orgSlug } = await params;
    redirect(createOrganizationAppRoute(orgSlug, APP_ROUTES.SETTINGS.CREDITS));
  }

  return <SettingsSubscriptionPage />;
}
