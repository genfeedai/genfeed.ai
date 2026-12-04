import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import type { SettingsOrganizationSubscriptionRouteProps } from '@/features/settings/props/subscription-page.props';
import SettingsOrganizationSubscriptionContent from './subscription-route-content';

export const generateMetadata = createPageMetadata('Subscription Settings');

export default function SettingsOrganizationSubscriptionRoute({
  params,
}: SettingsOrganizationSubscriptionRouteProps) {
  return (
    <Suspense fallback={null}>
      <SettingsOrganizationSubscriptionContent params={params} />
    </Suspense>
  );
}
