import BotsPage from '@protected/automation/bots/bots-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('bots');

export default function BotsPageWrapper() {
  return (
    <Suspense fallback={null}>
      <BotsPage />
    </Suspense>
  );
}
