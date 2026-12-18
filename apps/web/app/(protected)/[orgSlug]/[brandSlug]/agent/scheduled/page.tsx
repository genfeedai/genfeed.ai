import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import ErrorBoundary from '@ui/display/error-boundary/ErrorBoundary';
import { Suspense } from 'react';
import ScheduledPage from '../../automation/scheduled/ScheduledPage';

export const generateMetadata = createPageMetadata('Scheduled Jobs');

export default function AgentScheduledJobsPage() {
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <ScheduledPage />
      </Suspense>
    </ErrorBoundary>
  );
}
