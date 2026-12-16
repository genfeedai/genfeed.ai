import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import AdsCampaignsPage from '@/features/ads/AdsCampaignsPage';
import AdsScope from '@/features/ads/AdsScope';

export const generateMetadata = createPageMetadata('Ads Campaigns');

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AdsScope>
        <AdsCampaignsPage />
      </AdsScope>
    </Suspense>
  );
}
