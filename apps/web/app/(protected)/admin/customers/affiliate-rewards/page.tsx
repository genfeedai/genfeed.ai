import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import ReferralRewardsList from './referral-rewards-list';

export const generateMetadata = createAdminPageMetadata('affiliateRewards');

export default function ReferralRewardsPage() {
  return (
    <Suspense fallback={null}>
      <ReferralRewardsList />
    </Suspense>
  );
}
