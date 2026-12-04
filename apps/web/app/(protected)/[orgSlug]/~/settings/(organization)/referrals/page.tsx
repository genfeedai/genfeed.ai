import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import type { SettingsOrganizationSubscriptionRouteProps } from '@/features/settings/props/subscription-page.props';
import SettingsOrganizationReferralsContent from './referrals-route-content';

export const generateMetadata = createPageMetadata('Affiliates');

export default function SettingsOrganizationReferralsRoute({
  params,
}: SettingsOrganizationSubscriptionRouteProps) {
  return (
    <Suspense fallback={null}>
      <SettingsOrganizationReferralsContent params={params} />
    </Suspense>
  );
}
