import { PageScope } from '@genfeedai/contracts';
import { Suspense } from 'react';
import LocalizedActivitiesList from '@/components/activity/LocalizedActivitiesList';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('activities');

export default function ActivitiesPage() {
  return (
    <Suspense fallback={null}>
      <LocalizedActivitiesList
        scope={PageScope.SUPERADMIN}
        isStatsEnabled={false}
        isFiltersEnabled={false}
      />
    </Suspense>
  );
}
