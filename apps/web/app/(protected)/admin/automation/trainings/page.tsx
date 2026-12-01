import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import AdminTrainingsPage from './admin-trainings-page';

export const generateMetadata = createAdminPageMetadata('adminModelTraining');

export default function TrainingsPage() {
  return (
    <Suspense fallback={null}>
      <AdminTrainingsPage />
    </Suspense>
  );
}
