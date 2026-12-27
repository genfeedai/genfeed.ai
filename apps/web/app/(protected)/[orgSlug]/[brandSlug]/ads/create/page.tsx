import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import AdsCreatePage from '@/features/ads/AdsCreatePage';
import AdsScope from '@/features/ads/AdsScope';

export const generateMetadata = createPageMetadata('New Ad');

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AdsScope>
        <AdsCreatePage />
      </AdsScope>
    </Suspense>
  );
}
