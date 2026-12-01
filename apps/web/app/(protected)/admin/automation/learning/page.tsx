import LearningPage from '@protected/automation/learning/learning-page';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('learning');

export default function LearningRoutePage() {
  return (
    <Suspense fallback={null}>
      <LearningPage />
    </Suspense>
  );
}
