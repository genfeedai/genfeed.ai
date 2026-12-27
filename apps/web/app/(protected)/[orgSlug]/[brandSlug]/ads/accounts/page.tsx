import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import AdsAccountsPage from '@/features/ads/AdsAccountsPage';
import AdsScope from '@/features/ads/AdsScope';

export const generateMetadata = createPageMetadata('Ad Accounts');

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AdsScope>
        <AdsAccountsPage />
      </AdsScope>
    </Suspense>
  );
}
