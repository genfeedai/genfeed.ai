import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import AdminAgentsPage from './admin-agents-page';

export const generateMetadata = createAdminPageMetadata('agents');

export default function AgentsPage() {
  return (
    <Suspense fallback={null}>
      <AdminAgentsPage />
    </Suspense>
  );
}
