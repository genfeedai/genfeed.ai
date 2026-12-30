import AdminModelsPageContent from '@app/(protected)/admin/automation/models/admin-models-page-content';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('models');

export default function AdminModelsPage() {
  return (
    <Suspense fallback={null}>
      <AdminModelsPageContent />
    </Suspense>
  );
}
