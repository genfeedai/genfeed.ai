import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import ErrorBoundary from '@ui/display/error-boundary/ErrorBoundary';
import { Suspense } from 'react';
import ScheduledPage from './ScheduledPage';

export const generateMetadata = createPageMetadata('Scheduled');

export default function AutomationScheduledPage() {
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <ScheduledPage />
      </Suspense>
    </ErrorBoundary>
  );
}
