import dynamic from 'next/dynamic';
import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';

export const generateMetadata = createAdminPageMetadata('workflows');
const WorkflowsPage = dynamic(
  () => import('@protected/automation/workflows/workflows-page'),
);

export default function WorkflowsPageWrapper() {
  return (
    <Suspense fallback={null}>
      <WorkflowsPage />
    </Suspense>
  );
}
