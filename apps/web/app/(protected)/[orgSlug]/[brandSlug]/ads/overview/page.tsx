import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import AdsOverviewPage from '@/features/ads/AdsOverviewPage';
import AdsScope from '@/features/ads/AdsScope';

export const generateMetadata = createPageMetadata('Ads Overview');

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AdsScope>
        <AdsOverviewPage />
      </AdsScope>
    </Suspense>
  );
}
