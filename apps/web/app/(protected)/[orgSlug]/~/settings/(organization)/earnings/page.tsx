import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import type { SettingsOrganizationSubscriptionRouteProps } from '@/features/settings/props/subscription-page.props';
import SettingsOrganizationEarningsContent from './earnings-route-content';

export const generateMetadata = createPageMetadata('Earnings');

export default function SettingsOrganizationEarningsRoute({
  params,
}: SettingsOrganizationSubscriptionRouteProps) {
  return (
    <Suspense fallback={null}>
      <SettingsOrganizationEarningsContent params={params} />
    </Suspense>
  );
}
