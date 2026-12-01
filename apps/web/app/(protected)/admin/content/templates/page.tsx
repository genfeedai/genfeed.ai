import TemplatesPage from '@protected/content/templates/templates-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('templates');

export default function TemplatesPageWrapper() {
  return (
    <Suspense fallback={null}>
      <TemplatesPage />
    </Suspense>
  );
}
