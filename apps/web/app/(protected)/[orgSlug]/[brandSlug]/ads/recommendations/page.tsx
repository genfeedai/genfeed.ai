import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import AdsRecommendationsPage from '@/features/ads/AdsRecommendationsPage';
import AdsScope from '@/features/ads/AdsScope';

export const generateMetadata = createPageMetadata('Ad Recommendations');

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AdsScope>
        <AdsRecommendationsPage />
      </AdsScope>
    </Suspense>
  );
}
