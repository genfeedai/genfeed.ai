import { Suspense } from 'react';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import AgentFailuresPage from './content';

export const generateMetadata = createAdminPageMetadata('agentFailures');

export default function AgentFailuresPageWrapper() {
  return (
    <Suspense fallback={null}>
      <AgentFailuresPage />
    </Suspense>
  );
}
