import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { Suspense } from 'react';
import RunsPage from './RunsPage';

export const generateMetadata = createPageMetadata('Runs');

export default function AutomationRunsPage() {
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <RunsPage />
      </Suspense>
    </ErrorBoundary>
  );
}
