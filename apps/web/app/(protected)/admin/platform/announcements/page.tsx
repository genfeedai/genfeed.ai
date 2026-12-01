import AnnouncementsPage from '@protected/platform/announcements/announcements-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('announcements');

export default function AnnouncementsRoutePage() {
  return (
    <Suspense fallback={null}>
      <AnnouncementsPage />
    </Suspense>
  );
}
