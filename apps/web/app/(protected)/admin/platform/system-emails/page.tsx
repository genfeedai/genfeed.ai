import SystemEmailsPage from '@protected/platform/system-emails/system-emails-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('systemEmails');

export default function SystemEmailsRoutePage() {
  return (
    <Suspense fallback={null}>
      <SystemEmailsPage />
    </Suspense>
  );
}
