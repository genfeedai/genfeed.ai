import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import AdsCreativesPage from '@/features/ads/AdsCreativesPage';
import AdsScope from '@/features/ads/AdsScope';

export const generateMetadata = createPageMetadata('Ads Creatives');

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AdsScope>
        <AdsCreativesPage />
      </AdsScope>
    </Suspense>
  );
}
