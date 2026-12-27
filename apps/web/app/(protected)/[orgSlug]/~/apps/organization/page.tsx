import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import OrganizationAvailabilityPage from './OrganizationAvailabilityPage';

export const generateMetadata = createPageMetadata('Apps');

export default function OrganizationAppsAvailabilityRoute() {
  return (
    <Suspense fallback={null}>
      <OrganizationAvailabilityPage />
    </Suspense>
  );
}
